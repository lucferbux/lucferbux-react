---
slug: "/kubernetes-apply-to-packet"
date: "2027-01-02"
title: "Qué pasa de verdad después de kubectl apply"
kicker: "Kubernetes"
excerpt: "Un montón de pasos entre un YAML y un paquete que llega a tu pod, y solo los primeros son síncronos. Saber quién escribe qué convierte casi toda la depuración en recorrer una lista."
tags: [kubernetes, fundamentos, depuración, redes]
featuredImage: "/images/banners/kubernetes-apply-to-packet.svg"
---

He vuelto a los básicos de Kubernetes. Llevaba años usándolo y seguía sin poder contar, en orden, qué pasa entre `kubectl apply` y la primera petición que llega a un pod nuevo. Me sabía las cajas. No sabía quién escribía qué, ni cuándo.

Aprender ese orden me ha cambiado la forma de depurar. Casi todos los «mi pod no funciona» son una cadena que se ha parado en un eslabón, y cada eslabón tiene un solo dueño.

## Nadie llama a nadie

Esta es la idea que simplifica todo lo demás. El API server no le dice al scheduler que planifique, y el scheduler no le dice al kubelet que arranque nada. Cada componente **vigila** la API, ve un cambio que le toca, hace una cosa pequeña y escribe el resultado. Esa escritura es lo que ve el siguiente.

```play title="De un YAML a un pod en marcha"
nodes: kubectl | API server | etcd
nodes: Controllers | Scheduler | Kubelet
kubectl -> API server (apply): Envías un Deployment. El API server comprueba quién eres, si puedes hacerlo y si el objeto es válido.
API server -> etcd (write) [etcd = Deployment]: Se guarda, y `kubectl` recibe su respuesta. «Aplicado» quiere decir guardado. Todavía no se está ejecutando nada.
API server -> Controllers (watch event) [Controllers = sees Deployment]: El controlador de Deployments ve el objeto nuevo en su watch. Nadie lo ha llamado.
Controllers -> API server (create) [etcd = 3 Pods, no node; Controllers = idle]: Crea un ReplicaSet, y el controlador de ReplicaSets crea tres pods. Su `nodeName` está vacío.
API server -> Scheduler (pod, no node) [Scheduler = filter, score]: El scheduler vigila justo eso: pods sin nodo. Descarta los nodos en los que no caben y puntúa el resto.
Scheduler -> API server (bind) [etcd = Pods on node-2; Scheduler = idle]: Todo lo que produce es un campo. Escribe el nombre del nodo en el pod, y no arranca nada.
API server -> Kubelet (pod for me) [Kubelet = starting]: El kubelet de `node-2` vigila los pods que llevan su nombre. Ahora hay uno.
Kubelet -> API server (status) [Kubelet = Running; etcd = Pods Ready]: Le consigue una IP, monta volúmenes, descarga imágenes, arranca los contenedores y pasa las sondas. Después escribe el estado.
```

Fíjate en dónde acaba la parte síncrona: en el segundo paso. Por eso un `kubectl apply` en verde dentro de un pipeline demuestra tan poco. Si quieres esperar al resto, dilo:

```bash
kubectl apply -f deployment.yaml
kubectl rollout status deployment/web --timeout=120s
```

## El último tramo: de Ready a un paquete

Un pod en marcha todavía no recibe tráfico. Faltan tres cosas, y son de otros componentes:

1. La **sonda de readiness** pasa, y el kubelet escribe `Ready=True` en el pod.
2. El **controlador de EndpointSlices** ve un pod listo que encaja con el selector de un Service, y añade su IP y su puerto a la lista.
3. **kube-proxy**, o un plano de datos con eBPF como Cilium, vigila esas listas y programa las reglas en todos los nodos.

Solo entonces la IP del Service lleva a tu pod. Un Service no es un proceso que reenvía peticiones: es un nombre y un conjunto de reglas copiadas en cada nodo.

## Depurar es buscar la última escritura

Como cada paso deja rastro en la API, depurar es recorrer la lista: busca el último componente que escribió algo y mira al siguiente.

| Lo que ves | Quién escribió el último | Dónde mirar |
| --- | --- | --- |
| `403`, o el rechazo de un webhook | Nadie | RBAC, políticas de admisión |
| Hay Deployment y no hay pods | Controlador de Deployments | `kubectl describe rs`: cuota, un webhook que rechaza pods |
| `Pending` | Controlador de ReplicaSets | Lo dice el evento: `0/5 nodes are available: …` |
| `ContainerCreating` durante minutos | Scheduler | El nodo: plugin de red, un volumen que no se conecta |
| `ImagePullBackOff`, `CrashLoopBackOff` | Kubelet | Nombre y credenciales de la imagen; `kubectl logs --previous` |
| `Running`, pero no `Ready` | Kubelet | La sonda de readiness |
| `Ready`, pero el Service no responde | Kubelet | `kubectl get endpointslices`: selector, `targetPort`, NetworkPolicy |

> [!TIP]
> `kubectl get events --sort-by=.lastTimestamp` es esta tabla entera, en orden. Ahora empiezo por ahí, antes de abrir ningún log.

## Borrar lleva una carrera dentro

El camino de vuelta me sorprendió más. Borrar un pod solo escribe en él un `deletionTimestamp`. Desde ahí salen dos carriles **a la vez**, y ninguno espera al otro.

```play title="Por qué un despliegue puede perder peticiones"
nodes: API server
nodes: Kubelet | Dataplane
nodes: Pod | Load balancer | Client
API server [API server = deletionTimestamp; Pod = serving]: El pod queda marcado para borrar. Sigue en marcha y sigue recibiendo tráfico.
API server -> Kubelet, Dataplane (watch event): Los dos carriles salen a la vez. Uno parará el contenedor; el otro dejará de mandarle peticiones.
Kubelet -> Pod (SIGTERM) [Pod = shutting down]: El kubelet es rápido. La aplicación recibe la señal y, si no hace nada especial, se cierra.
Client -> Load balancer (request) [Load balancer = old pod list]: Mientras tanto llega una petición, y el balanceador aún no se ha enterado.
Load balancer -> Pod (request) [Pod = gone]: La manda a un pod que ya no escucha. El cliente ve un error, en un despliegue en el que no ha fallado nada.
Dataplane [Dataplane = pod removed; Load balancer = new pod list]: Las reglas se ponen al día un momento después. Tarde para esa petición.
```

El arreglo no es elegante, y funciona: esperar unos segundos antes de parar, para que el carril lento termine.

```yaml title="deployment.yaml" {4,8}
spec:
  template:
    spec:
      terminationGracePeriodSeconds: 60
      containers:
        - name: web
          lifecycle: { preStop: { sleep: { seconds: 10 } } }
```

Además, la aplicación tiene que acabar las peticiones que ya tenía cuando llega el `SIGTERM`. Y el plazo tiene que cubrir la más larga: treinta segundos, el valor por defecto, sobran para una página web y se quedan cortos para un modelo de lenguaje que va por la mitad de una respuesta larga.

## Ponte a prueba

```quiz
`kubectl apply` ha terminado sin errores. ¿Qué sabes seguro?
- Los pods ya tienen nodo
+ El objeto está guardado en etcd
- La imagen existe y se puede descargar
> Todo lo que va después de la escritura es asíncrono. La imagen solo se busca cuando un kubelet intenta descargarla, varios pasos más tarde.

Un pod está `Running` y `Ready`, pero su Service no responde. ¿Qué componente miras el último?
- El EndpointSlice, por si el selector no encuentra nada
- El `targetPort` del Service
+ El scheduler
> El scheduler terminó su trabajo al escribir el nombre del nodo. Si un pod listo no recibe tráfico, el problema está entre el Service y el pod.

¿Por qué un `sleep` en `preStop` reduce los errores de un despliegue?
+ Da tiempo a que los balanceadores olviden el pod antes de que pare
- Da tiempo a que arranque el pod nuevo
- Hace que el kubelet espere al scheduler
> Parar el contenedor y quitarlo de las reglas de tráfico van en paralelo. El `sleep` deja que gane lo segundo.
```

## Lo que este modelo se deja

Es un mapa, y simplifica. Los gateways y las mallas de servicios añaden sus propios vigilantes a la cadena. Los *init containers*, los *sidecars* y la conexión de volúmenes esconden cada uno una pequeña historia dentro del paso del kubelet. Y no dice nada de qué pasa cuando se rompe un watch, que es donde entra [la maquinaria de client-go](/blog/client-go-informers-workqueue).

Pero me da la pregunta que me faltaba. Ya no me pregunto «¿por qué no funciona?». Me pregunto «¿quién fue el último en escribir?».

## Para seguir leyendo

- [Conceptos de la API de Kubernetes](https://kubernetes.io/docs/reference/using-api/api-concepts/) — watches, versiones de recursos y bookmarks, en la fuente.
- [Ciclo de vida de un pod](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/) — fases, sondas y terminación, con detalle.
- [Operadores con kubebuilder](/blog/kubernetes-operators-kubebuilder) — cómo añadir tu propio eslabón a la cadena.
