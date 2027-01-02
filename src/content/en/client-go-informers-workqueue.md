---
slug: "/client-go-informers-workqueue"
date: "2027-01-02"
title: "client-go from the inside: the machine under every controller"
kicker: "Kubernetes"
excerpt: "controller-runtime hides a watch, a cache and a queue. I took the framework away to see what each one promises, and why your Reconcile can be so simple."
tags: [kubernetes, go, client-go, operators, controllers]
featuredImage: "/images/banners/client-go-informers-workqueue.svg"
---

When I wrote about [building an operator with kubebuilder](/blog/kubernetes-operators-kubebuilder), I said that a reconcile loop should be idempotent and level-triggered, and moved on. It's good advice. It's also advice you can follow without knowing why it works.

So I've been studying the layer below. controller-runtime is a comfortable face on top of `client-go`, and `client-go` has three pieces that do the hard part: a **watch** that doesn't lose changes, a **cache** that everybody reads, and a **queue** that never gives the same object to two workers. Once you see them, the rules for writing controllers stop being rules. They are consequences.

## The whole trip, once

```play title="From a change in the API to your Reconcile"
nodes: API server | Reflector | Cache
nodes: Handler | Workqueue | Worker
API server -> Reflector (LIST) [Reflector = at version 1000]: At start-up it asks for everything, once. The answer carries a version number: a photo of the cluster at that moment.
Reflector -> Cache (fill) [Cache = 40 objects, synced]: The objects go into a local store. Until this is done no worker may start, or it would take "not loaded yet" for "doesn't exist".
API server -> Reflector (WATCH: web changed) [Reflector = at version 1001]: From that version on it receives only changes, with no gap and no repeats.
Reflector -> Cache (update) [Cache = web is v2]: First the cache is brought up to date.
Cache -> Handler (notify): Then the handlers hear about it. In a well-written controller they do almost nothing.
Handler -> Workqueue (add "shop/web") [Workqueue = shop/web]: The handler queues a name. Not the object, not the change: only which one to look at.
Workqueue -> Worker (get) [Workqueue = empty; Worker = owns shop/web]: One worker takes the key. Nobody else can have it until this one finishes.
Worker -> API server (write) [Worker = done]: Your code reads the current state from the cache, compares it with what should be there, and writes the difference. That write comes back as a watch event, and the circle closes.
```

Look at the sixth step again. The event is thrown away. All that survives is a name, so your code can't know *what* changed, only *which* object to look at. That's what "level-triggered" means in practice: you couldn't react to the event even if you wanted to.

## The watch: how it doesn't lose anything

Every object carries a `resourceVersion`, and so does every list. The protocol is short:

- **LIST** returns the objects and the version of the photo.
- **WATCH** from that version returns what came after it.
- If the connection drops, you watch again from the last version you saw.
- **Bookmarks** are empty events that only say "you're at version 1450", so that a quiet watch doesn't fall too far behind.

And when you do fall too far behind? etcd keeps old versions for about five minutes. Ask for an older one and the answer is `410 Gone`. The reflector then lists everything again and replaces the cache.

> [!WARNING]
> A `resourceVersion` is not a clock. Use it to resume a watch or to detect a conflict. Don't compare two of them in your own code to decide which object is newer.

That relist has a subtle effect. If an object was deleted while you weren't looking, no delete event ever arrives: the object simply isn't in the new list. `client-go` notices, and hands your handler a *tombstone* with the last state it knew. In plain `client-go` you have to unwrap it. controller-runtime does it for you.

## The queue: three small promises

The workqueue is my favourite piece, because it's tiny and it carries most of the weight. It keeps what is **waiting**, what is being **processed**, and what became **dirty** in the meantime. From that come three promises:

1. A key that is already waiting isn't added twice.
2. Two workers never hold the same key.
3. If a key changes while a worker holds it, it goes back in the queue when the worker finishes.

```sim workqueue title="Ten changes, two reconciles"
Press "10 changes to web" and count the reconciles. Then make `shop/db` fail, send it a change, and watch its wait double while the others carry on.
```

Ten changes cost two reconciles: the one that was already running, and one more that sees the final state. The eight in between never needed to be seen. This is also why there's no need for a lock per object in your `Reconcile`: the second promise already is that lock.

The back-off is the other half. By default a key that fails waits 5 ms, then 10, then 20, up to about 16 minutes, and each key has its own count. Alongside it, a shared limit of 10 retries per second (with bursts of 100) protects the API server when everything fails at once.

## The same controller, without the framework

It fits on a screen. I find it worth reading once, because afterwards nothing in controller-runtime is magic.

```go title="main.go" {2,13,19,29}
func run(ctx context.Context, cs kubernetes.Interface) {
	factory := informers.NewSharedInformerFactory(cs, 10*time.Hour)
	deployments := factory.Apps().V1().Deployments()
	queue := workqueue.NewTypedRateLimitingQueue(
		workqueue.DefaultTypedControllerRateLimiter[string]())

	enqueue := func(obj any) { // understands tombstones too
		if key, err := cache.DeletionHandlingMetaNamespaceKeyFunc(obj); err == nil {
			queue.Add(key)
		}
	}
	deployments.Informer().AddEventHandler(cache.ResourceEventHandlerFuncs{
		AddFunc:    enqueue, // handlers only queue a name
		UpdateFunc: func(_, obj any) { enqueue(obj) },
		DeleteFunc: enqueue,
	})

	factory.Start(ctx.Done())
	if !cache.WaitForCacheSync(ctx.Done(), deployments.Informer().HasSynced) {
		return // never decide with a half-full cache
	}
	for range 4 {
		go wait.UntilWithContext(ctx, func(ctx context.Context) {
			for processNext(ctx, queue, deployments.Lister()) {
			}
		}, time.Second)
	}
	<-ctx.Done()
	queue.ShutDown() // wakes every blocked worker so it can leave
}
```

And what each worker does with a key:

```go title="main.go" {7,12,15,18}
func processNext(ctx context.Context, queue workqueue.TypedRateLimitingInterface[string],
	lister appslisters.DeploymentLister) bool {
	key, shutdown := queue.Get()
	if shutdown {
		return false
	}
	defer queue.Done(key) // if it got dirty meanwhile, it comes back

	namespace, name, _ := cache.SplitMetaNamespaceKey(key)
	d, err := lister.Deployments(namespace).Get(name)
	if err == nil {
		err = reconcile(ctx, d.DeepCopy()) // the cache is shared: copy first
	}
	if err != nil && !apierrors.IsNotFound(err) {
		queue.AddRateLimited(key) // later, and later each time
		return true
	}
	queue.Forget(key) // success: the back-off starts from zero again
	return true
}
```

With controller-runtime the Manager writes all this, and your return value decides the last four lines: an error means `AddRateLimited`, and a clean return means `Forget`.

## Three bugs that now make sense

**Changing what the cache gave you.** A lister returns a pointer to the same object every other goroutine reads. Edit a label on it and you've changed the cluster's state for your whole process, without writing anything to the cluster. Hence the `DeepCopy`. controller-runtime copies by default, so the mistake comes back the day someone turns that off to save memory.

**Reading your own write.** You create a Deployment, and the next reconcile doesn't find it, because the cache hasn't heard yet. If your code then creates another one, you have two. Deterministic names solve it: the second create fails with `AlreadyExists`, and that is harmless.

**Working in the handler.** A handler that calls an external API blocks the ones queued behind it. Handlers queue names; workers work.

```quiz
Your controller was down for an hour and 200 changes happened to one object. How many reconciles does it need when it comes back?
- 200, one for each change
+ One: it lists the current state and compares
- None: those changes are lost
> At start-up there is a LIST, every object becomes a key, and each key is looked at once. The history doesn't matter, only where things are now.

You raise the number of workers from 1 to 10. Can two of them reconcile `shop/web` at the same time?
- Yes, so the code needs a mutex
- Only if the object changes very quickly
+ No: the queue doesn't hand out a key that is being processed
> A change that arrives meanwhile marks the key as dirty, and it is queued again when the worker calls `Done`.

A reconcile creates a child, and the next one doesn't find it. What is the sound fix?
- Sleep a second before returning
- Read from the API server every time
+ Give the child a name derived from the parent, so that creating it twice is harmless
> The cache is always slightly late. Code that gives the right result with an old read doesn't need to care how late it is.
```

## When to go down to this level

Almost never, to write it. With kubebuilder you get all of this, better tested than mine would be. I'd only use bare `client-go` for a small tool that watches one thing, or for a case where the framework's memory or start-up cost really hurts.

To read it, though, yes. When a controller is slow, the questions are about these pieces: how deep the queue is, how long a key waits in it, how many retries there are. They're the first metrics controller-runtime exports, and now I know what they measure.

## Further reading

- [sample-controller](https://github.com/kubernetes/sample-controller) — the official example of a controller in plain `client-go`.
- [Efficient detection of changes](https://kubernetes.io/docs/reference/using-api/api-concepts/#efficient-detection-of-changes) — LIST, WATCH, `410 Gone` and bookmarks.
- [What really happens after kubectl apply](/blog/kubernetes-apply-to-packet) — the chain these controllers form together.
