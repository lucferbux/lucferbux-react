---
slug: "/kubernetes-apply-to-packet"
date: "2027-01-02"
title: "What really happens after kubectl apply"
kicker: "Kubernetes"
excerpt: "There are many steps between a YAML file and a packet reaching your pod, and only the first ones are synchronous. Knowing who writes what turns most debugging into walking a list."
tags: [kubernetes, fundamentals, debugging, networking]
featuredImage: "/images/banners/kubernetes-apply-to-packet.svg"
---

I've been going back to the basics of Kubernetes. I had used it for years, and I could still not say, in order, what happens between `kubectl apply` and the first request reaching a new pod. I knew the boxes. I didn't know who wrote what, or when.

Learning that order changed how I debug. Almost every "my pod doesn't work" is a chain that stopped at one link, and each link has one owner.

## Nobody calls anybody

This is the idea that makes the rest simple. The API server doesn't tell the scheduler to schedule, and the scheduler doesn't tell the kubelet to start anything. Each component **watches** the API, notices a change that concerns it, does one small thing and writes the result back. That write is what the next one notices.

```play title="From a YAML file to a running pod"
nodes: kubectl | API server | etcd
nodes: Controllers | Scheduler | Kubelet
kubectl -> API server (apply): You send a Deployment. The API server checks who you are, whether you may do it, and whether the object is valid.
API server -> etcd (write) [etcd = Deployment]: It is stored, and `kubectl` gets its answer. Applied means stored. Nothing is running yet.
API server -> Controllers (watch event) [Controllers = sees Deployment]: The Deployment controller notices the new object through its watch. Nobody called it.
Controllers -> API server (create) [etcd = 3 Pods, no node; Controllers = idle]: It creates a ReplicaSet, and the ReplicaSet controller creates three pods. Their `nodeName` is empty.
API server -> Scheduler (pod, no node) [Scheduler = filter, score]: The scheduler watches for exactly that: pods without a node. It discards the nodes that don't fit and scores the rest.
Scheduler -> API server (bind) [etcd = Pods on node-2; Scheduler = idle]: Its whole output is one field. It writes the node's name on the pod, and starts nothing.
API server -> Kubelet (pod for me) [Kubelet = starting]: The kubelet of `node-2` watches pods with its own name on them. Now there is one.
Kubelet -> API server (status) [Kubelet = Running; etcd = Pods Ready]: It gets the pod an IP, mounts volumes, pulls images, starts the containers and runs the probes. Then it writes the status.
```

Notice where the synchronous part ends: at the second step. That's why a green `kubectl apply` in a pipeline proves so little. If you want to wait for the rest, say so:

```bash
kubectl apply -f deployment.yaml
kubectl rollout status deployment/web --timeout=120s
```

## The last stretch: from Ready to a packet

A running pod still receives no traffic. Three more things have to happen, and they belong to other components:

1. The **readiness probe** passes, and the kubelet writes `Ready=True` on the pod.
2. The **EndpointSlice controller** sees a ready pod that matches a Service's selector, and adds its IP and port to the slice.
3. **kube-proxy**, or an eBPF dataplane such as Cilium, watches the slices and programs the rules on every node.

Only then does the Service's IP lead to your pod. A Service is not a process that forwards requests: it is a name, and a set of rules copied to every node.

## Debug by finding the last write

Since each step leaves a trace in the API, debugging is walking the list: find the last component that wrote something, and look at the next one.

| What you see | Who wrote last | Where to look |
| --- | --- | --- |
| `403`, or a rejection from a webhook | Nobody | RBAC, admission policies |
| Deployment exists, no pods | Deployment controller | `kubectl describe rs`: quota, a webhook that rejects pods |
| `Pending` | ReplicaSet controller | The event says it: `0/5 nodes are available: …` |
| `ContainerCreating` for minutes | Scheduler | The node: network plugin, a volume that doesn't attach |
| `ImagePullBackOff`, `CrashLoopBackOff` | Kubelet | Image name and credentials; `kubectl logs --previous` |
| `Running`, not `Ready` | Kubelet | The readiness probe |
| `Ready`, but the Service times out | Kubelet | `kubectl get endpointslices`: selector, `targetPort`, NetworkPolicy |

> [!TIP]
> `kubectl get events --sort-by=.lastTimestamp` is this whole table in time order. I start there now, before opening any log.

## Deleting has a race in it

The way back surprised me more. Deleting a pod only writes a `deletionTimestamp` on it. From there two lanes start **at the same time**, and neither waits for the other.

```play title="Why a rollout can drop requests"
nodes: API server
nodes: Kubelet | Dataplane
nodes: Pod | Load balancer | Client
API server [API server = deletionTimestamp; Pod = serving]: The pod is marked for deletion. It is still running and still receiving traffic.
API server -> Kubelet, Dataplane (watch event): Both lanes start together. One will stop the container; the other will stop sending it requests.
Kubelet -> Pod (SIGTERM) [Pod = shutting down]: The kubelet is quick. The application gets the signal and, if it does nothing special, closes.
Client -> Load balancer (request) [Load balancer = old pod list]: Meanwhile a request arrives, and the load balancer has not heard the news.
Load balancer -> Pod (request) [Pod = gone]: It sends the request to a pod that no longer listens. The client sees an error, in a rollout where nothing failed.
Dataplane [Dataplane = pod removed; Load balancer = new pod list]: The rules catch up a moment later. Too late for that request.
```

The fix is not elegant, and it works: wait a few seconds before stopping, so the slow lane can finish.

```yaml title="deployment.yaml" {4,8}
spec:
  template:
    spec:
      terminationGracePeriodSeconds: 60
      containers:
        - name: web
          lifecycle: { preStop: { sleep: { seconds: 10 } } }
```

The application also has to finish the requests it already has when `SIGTERM` arrives. And the grace period has to cover the longest of them: thirty seconds, the default, is plenty for a web page and short for a language model that is halfway through a long answer.

## Check yourself

```quiz
`kubectl apply` returned without errors. What do you know for certain?
- The pods have been scheduled
+ The object is stored in etcd
- The image exists and can be pulled
> Everything after the write is asynchronous. The image is only looked up when a kubelet tries to pull it, several steps later.

A pod is `Running` and `Ready`, but its Service times out. Which component do you look at last?
- The EndpointSlice, in case the selector matches nothing
- The `targetPort` of the Service
+ The scheduler
> The scheduler finished its job when it wrote the node's name. A ready pod that gets no traffic is a problem between the Service and the pod.

Why does a `preStop` sleep reduce errors during a rollout?
+ It gives the load balancers time to forget the pod before it stops
- It gives the new pod time to start
- It makes the kubelet wait for the scheduler
> Stopping the container and removing it from the traffic rules run in parallel. The sleep lets the second one win.
```

## What this model leaves out

It's a map, and it has simplifications. Gateways and service meshes add their own watchers to the chain. Init containers, sidecars and volume attachment each hide a small story inside the kubelet's step. And it says nothing of what happens when a watch breaks, which is where [client-go's machinery](/blog/client-go-informers-workqueue) comes in.

But it gives me the question I was missing. I no longer ask "why doesn't it work?". I ask "who was the last one to write?".

## Further reading

- [Kubernetes API concepts](https://kubernetes.io/docs/reference/using-api/api-concepts/) — watches, resource versions and bookmarks, from the source.
- [Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/) — phases, probes and termination, in detail.
- [Operators with kubebuilder](/blog/kubernetes-operators-kubebuilder) — how to add your own link to the chain.
