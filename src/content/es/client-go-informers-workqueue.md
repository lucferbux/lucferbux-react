---
slug: "/client-go-informers-workqueue"
date: "2027-01-02"
title: "client-go por dentro: la máquina que hay debajo de cada controlador"
kicker: "Kubernetes"
excerpt: "controller-runtime esconde un watch, una caché y una cola. He quitado el framework para ver qué promete cada pieza, y por qué tu Reconcile puede ser tan sencillo."
tags: [kubernetes, go, client-go, operadores, controladores]
featuredImage: "/images/banners/client-go-informers-workqueue.svg"
---

Cuando escribí sobre [cómo hacer un operador con kubebuilder](/blog/kubernetes-operators-kubebuilder), dije que un bucle de reconciliación tiene que ser idempotente y *level-triggered*, y seguí adelante. Es un buen consejo. También es un consejo que se puede seguir sin saber por qué funciona.

Así que he estado estudiando la capa de debajo. controller-runtime es una cara cómoda encima de `client-go`, y `client-go` tiene tres piezas que hacen lo difícil: un **watch** que no pierde cambios, una **caché** que lee todo el mundo y una **cola** que nunca da el mismo objeto a dos workers. Cuando las ves, las reglas para escribir controladores dejan de ser reglas. Son consecuencias.

## El viaje entero, una vez

```play title="De un cambio en la API a tu Reconcile"
nodes: API server | Reflector | Cache
nodes: Handler | Workqueue | Worker
API server -> Reflector (LIST) [Reflector = at version 1000]: Al arrancar lo pide todo, una vez. La respuesta trae un número de versión: una foto del clúster en ese momento.
Reflector -> Cache (fill) [Cache = 40 objects, synced]: Los objetos van a un almacén local. Hasta que acaba no puede empezar ningún worker, o confundiría «aún no cargado» con «no existe».
API server -> Reflector (WATCH: web changed) [Reflector = at version 1001]: Desde esa versión solo recibe cambios, sin huecos y sin repetidos.
Reflector -> Cache (update) [Cache = web is v2]: Lo primero es poner al día la caché.
Cache -> Handler (notify): Después se enteran los handlers. En un controlador bien escrito no hacen casi nada.
Handler -> Workqueue (add "shop/web") [Workqueue = shop/web]: El handler apunta un nombre. Ni el objeto ni el cambio: solo cuál hay que mirar.
Workqueue -> Worker (get) [Workqueue = empty; Worker = owns shop/web]: Un worker se lleva la clave. Nadie más puede tenerla hasta que termine.
Worker -> API server (write) [Worker = done]: Tu código lee el estado actual en la caché, lo compara con lo que debería haber y escribe la diferencia. Esa escritura vuelve como evento del watch, y se cierra el círculo.
```

Mira otra vez el sexto paso. El evento se tira. Lo único que queda es un nombre, así que tu código no puede saber *qué* ha cambiado, solo *qué objeto* tiene que mirar. Eso es *level-triggered* en la práctica: no podrías reaccionar al evento ni queriendo.

## El watch: cómo no pierde nada

Cada objeto lleva un `resourceVersion`, y cada lista también. El protocolo es corto:

- **LIST** devuelve los objetos y la versión de la foto.
- **WATCH** desde esa versión devuelve lo que vino después.
- Si se corta la conexión, vuelves a vigilar desde la última versión que viste.
- Los **bookmarks** son eventos vacíos que solo dicen «vas por la versión 1450», para que un watch tranquilo no se quede demasiado atrás.

¿Y si te quedas demasiado atrás? etcd guarda las versiones antiguas unos cinco minutos. Si pides una anterior, la respuesta es `410 Gone`. Entonces el reflector vuelve a listarlo todo y sustituye la caché.

> [!WARNING]
> Un `resourceVersion` no es un reloj. Úsalo para retomar un watch o para detectar un conflicto. No compares dos en tu código para decidir qué objeto es más nuevo.

Esa segunda lista tiene un efecto sutil. Si borraron un objeto mientras no mirabas, nunca llega un evento de borrado: simplemente no está en la lista nueva. `client-go` se da cuenta y le pasa a tu handler una *tombstone* (una lápida) con el último estado que conocía. En `client-go` a pelo la tienes que abrir tú. controller-runtime lo hace por ti.

## La cola: tres promesas pequeñas

La *workqueue* es mi pieza favorita, porque es diminuta y lleva casi todo el peso. Guarda lo que **espera**, lo que se está **procesando** y lo que se ha **ensuciado** mientras tanto. De ahí salen tres promesas:

1. Una clave que ya está esperando no se añade dos veces.
2. Dos workers nunca tienen la misma clave.
3. Si una clave cambia mientras la tiene un worker, vuelve a la cola cuando ese worker acaba.

```sim workqueue title="Diez cambios, dos reconciles"
Pulsa «10 cambios en web» y cuenta los reconciles. Luego haz que falle `shop/db`, mándale un cambio y mira cómo su espera se duplica mientras los demás siguen.
```

Diez cambios cuestan dos reconciles: el que ya estaba en marcha y uno más, que ve el estado final. Los ocho de en medio no hacía falta verlos. Por eso tampoco necesitas un *lock* por objeto en tu `Reconcile`: la segunda promesa ya es ese *lock*.

El *back-off* es la otra mitad. Por defecto, una clave que falla espera 5 ms, luego 10, luego 20, hasta unos 16 minutos, y cada clave lleva su cuenta. Además, un límite común de 10 reintentos por segundo (con ráfagas de 100) protege al API server cuando falla todo a la vez.

## El mismo controlador, sin framework

Cabe en una pantalla. Creo que merece la pena leerlo una vez, porque después nada de controller-runtime parece magia.

```go title="main.go" {2,13,19,29}
func run(ctx context.Context, cs kubernetes.Interface) {
	factory := informers.NewSharedInformerFactory(cs, 10*time.Hour)
	deployments := factory.Apps().V1().Deployments()
	queue := workqueue.NewTypedRateLimitingQueue(
		workqueue.DefaultTypedControllerRateLimiter[string]())

	enqueue := func(obj any) { // también entiende las lápidas
		if key, err := cache.DeletionHandlingMetaNamespaceKeyFunc(obj); err == nil {
			queue.Add(key)
		}
	}
	deployments.Informer().AddEventHandler(cache.ResourceEventHandlerFuncs{
		AddFunc:    enqueue, // los handlers solo apuntan un nombre
		UpdateFunc: func(_, obj any) { enqueue(obj) },
		DeleteFunc: enqueue,
	})

	factory.Start(ctx.Done())
	if !cache.WaitForCacheSync(ctx.Done(), deployments.Informer().HasSynced) {
		return // nunca decidas con la caché a medias
	}
	for range 4 {
		go wait.UntilWithContext(ctx, func(ctx context.Context) {
			for processNext(ctx, queue, deployments.Lister()) {
			}
		}, time.Second)
	}
	<-ctx.Done()
	queue.ShutDown() // despierta a los workers bloqueados para que salgan
}
```

Y esto hace cada worker con una clave:

```go title="main.go" {7,12,15,18}
func processNext(ctx context.Context, queue workqueue.TypedRateLimitingInterface[string],
	lister appslisters.DeploymentLister) bool {
	key, shutdown := queue.Get()
	if shutdown {
		return false
	}
	defer queue.Done(key) // si se ensució mientras tanto, vuelve

	namespace, name, _ := cache.SplitMetaNamespaceKey(key)
	d, err := lister.Deployments(namespace).Get(name)
	if err == nil {
		err = reconcile(ctx, d.DeepCopy()) // la caché es compartida: copia antes
	}
	if err != nil && !apierrors.IsNotFound(err) {
		queue.AddRateLimited(key) // más tarde, y cada vez más tarde
		return true
	}
	queue.Forget(key) // bien: el back-off vuelve a empezar de cero
	return true
}
```

Con controller-runtime, todo esto lo escribe el Manager, y lo que devuelves decide las últimas líneas: un error significa `AddRateLimited`, y una vuelta limpia, `Forget`.

## Tres errores que ahora se entienden

**Cambiar lo que te ha dado la caché.** Un *lister* devuelve un puntero al mismo objeto que leen las demás goroutines. Si le cambias una etiqueta, has cambiado el estado del clúster para todo tu proceso, sin escribir nada en el clúster. De ahí el `DeepCopy`. controller-runtime copia por defecto, así que el error vuelve el día que alguien lo desactiva para ahorrar memoria.

**Leer lo que acabas de escribir.** Creas un Deployment y el siguiente reconcile no lo encuentra, porque la caché aún no se ha enterado. Si tu código crea entonces otro, ya tienes dos. Se arregla con nombres deterministas: la segunda creación falla con `AlreadyExists`, y eso no hace daño.

**Trabajar en el handler.** Un handler que llama a una API externa bloquea los avisos que vienen detrás. Los handlers apuntan nombres; los workers trabajan.

```quiz
Tu controlador ha estado caído una hora y un objeto ha cambiado 200 veces. ¿Cuántos reconciles necesita al volver?
- 200, uno por cambio
+ Uno: lista el estado actual y compara
- Ninguno: esos cambios se han perdido
> Al arrancar hay un LIST, cada objeto se convierte en una clave y cada clave se mira una vez. La historia da igual, solo importa cómo están las cosas ahora.

Subes los workers de 1 a 10. ¿Pueden dos reconciliar `shop/web` a la vez?
- Sí, así que hace falta un mutex
- Solo si el objeto cambia muy deprisa
+ No: la cola no entrega una clave que se está procesando
> Un cambio que llega mientras tanto marca la clave como sucia, y vuelve a la cola cuando el worker llama a `Done`.

Un reconcile crea un hijo y el siguiente no lo encuentra. ¿Cuál es el arreglo sólido?
- Esperar un segundo antes de volver
- Leer siempre del API server
+ Dar al hijo un nombre derivado del padre, para que crearlo dos veces no importe
> La caché siempre va un poco tarde. Un código que acierta con una lectura vieja no necesita preocuparse de cuánto.
```

## Cuándo bajar a este nivel

Para escribirlo, casi nunca. Con kubebuilder tienes todo esto, y mejor probado que lo que haría yo. Solo usaría `client-go` a pelo para una herramienta pequeña que vigile una cosa, o donde la memoria o el arranque del framework duelan de verdad.

Para leerlo, en cambio, sí. Cuando un controlador va lento, las preguntas son sobre estas piezas: cuánta cola hay, cuánto espera una clave, cuántos reintentos. Son las primeras métricas que exporta controller-runtime, y ahora sé qué miden.

## Para seguir leyendo

- [sample-controller](https://github.com/kubernetes/sample-controller) — el ejemplo oficial de un controlador con `client-go` a pelo.
- [Detección eficiente de cambios](https://kubernetes.io/docs/reference/using-api/api-concepts/#efficient-detection-of-changes) — LIST, WATCH, `410 Gone` y bookmarks.
- [Qué pasa de verdad después de kubectl apply](/blog/kubernetes-apply-to-packet) — la cadena que forman estos controladores juntos.
