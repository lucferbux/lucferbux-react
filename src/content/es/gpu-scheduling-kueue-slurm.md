---
slug: "/gpu-scheduling-kueue-slurm"
date: "2027-01-02"
title: "Colas para GPU: lo que saben Kueue y Slurm y Kubernetes no"
kicker: "Kubernetes"
excerpt: "El scheduler por defecto coloca los pods de uno en uno, y con entrenamientos eso puede dejar todas las GPU ocupadas y ninguna trabajando. Admisión en bloque, cuotas, backfill y un diccionario entre dos mundos."
tags: [kubernetes, gpu, kueue, slurm, entrenamiento, planificación]
featuredImage: "/images/banners/gpu-scheduling-kueue-slurm.svg"
---

El scheduler de Kubernetes se hizo para servicios. Una aplicación web con tres réplicas de las que solo caben dos es una aplicación que funciona, algo justa. Así que tiene sentido colocar cada pod en cuanto hay sitio.

Un entrenamiento no es así. Con 32 procesos que intercambian resultados en cada paso, 31 valen lo mismo que ninguno. Y ahí la buena costumbre de colocar lo que quepa se convierte en una trampa.

## Todas las GPU ocupadas, ninguna trabajando

Dos trabajos de 12 GPU cada uno y uno pequeño de 4, en un clúster con 16:

```sim gang title="Tres formas de repartir 16 GPU"
Dale a Reproducir con «Pod a pod» y mira dónde se para. Luego prueba las otras dos. Los colores apagados son GPU reservadas que no están trabajando.
```

El primer caso es un *deadlock* de libro. Lo que me preocupa es cómo se ve desde fuera: ni errores, ni pods que se caen, y una gráfica de ocupación al 100 %. El clúster más caro de la empresa, lleno y sin hacer nada.

La salida se llama **gang scheduling**: un trabajo entra entero o se queda fuera. Y en cuanto aceptas eso, necesitas algo que el scheduler no tiene, una *cola*. «Todavía no» pasa a ser una respuesta válida, y alguien tiene que acordarse de quién iba primero.

## Kueue: una puerta delante del scheduler

[Kueue](https://kueue.sigs.k8s.io/) no sustituye al scheduler de Kubernetes. Se pone delante. Kueue decide **si** un trabajo puede empezar y en **qué tipo** de hardware; el scheduler de siempre sigue decidiendo en **qué nodo**.

El truco que usa es sencillo. Los Jobs de Kubernetes tienen un campo `suspend`. Kueue se asegura de que lleguen suspendidos, y los suelta cuando les toca.

```play title="La vida de un trabajo con Kueue"
nodes: You | Job | Kueue
nodes: ClusterQueue | Scheduler | GPU nodes
You -> Job (create) [Job = suspended]: Creas un Job normal con una etiqueta más: el nombre de la cola. Kueue lo suspende al llegar, así que aún no existe ningún pod.
Kueue -> ClusterQueue (Workload) [Kueue = 4 pods, 32 GPUs; ClusterQueue = 24 of 64 free]: Kueue suma lo que necesita el trabajo entero y lo pone en la cola. Necesita 32 y hay 24 libres.
ClusterQueue [Kueue = waiting]: Espera sin retener nada. Esas 24 GPU siguen libres para quien pueda usarlas.
ClusterQueue [ClusterQueue = 40 of 64 free]: Acaba el trabajo de otro equipo, y ahora cabe entero.
Kueue -> Job (admit) [ClusterQueue = 8 of 64 free; Job = running; Kueue = admitted]: Se reserva cuota para los cuatro pods a la vez, se les apunta el tipo de hardware y se suelta el trabajo.
Job -> Scheduler (4 pods) [Scheduler = picks nodes]: Desde aquí es el Kubernetes que ya conoces. Los pods existen, y el scheduler busca un nodo para cada uno.
Scheduler -> GPU nodes (bind) [GPU nodes = 4 × 8 GPUs]: Caben todos, porque alguien lo comprobó antes de dejarlos entrar.
```

Hay cinco objetos, y me liaban hasta que le puse una pregunta a cada uno:

| Objeto | La pregunta que responde | Quién lo crea |
| --- | --- | --- |
| **ResourceFlavor** | ¿Qué tipos de hardware hay? | Administrador |
| **ClusterQueue** | ¿Cuánto puede usar este equipo de cada uno? | Administrador |
| **Cohort** | ¿Quién presta a quién lo que no usa? | Administrador |
| **LocalQueue** | ¿A qué puerta llamo desde mi namespace? | Administrador |
| **Workload** | ¿Qué necesita este trabajo, todo junto? | Kueue |

Para quien lanza el trabajo, todo eso se queda en una etiqueta:

```yaml title="train.yaml" {5-6}
apiVersion: batch/v1
kind: Job
metadata:
  name: finetune
  labels:
    kueue.x-k8s.io/queue-name: training
spec:
  parallelism: 4
  completions: 4
  template:
    spec:
      restartPolicy: Never
      containers:
        - name: train
          image: registry.example.com/train:1.4
          resources:
            limits: { nvidia.com/gpu: 8 }
```

Y el lado del administrador dice cuánto hay y cuánto se puede pedir prestado:

```yaml title="cluster-queue.yaml" {7,15-16}
apiVersion: kueue.x-k8s.io/v1beta2
kind: ClusterQueue
metadata:
  name: research
spec:
  namespaceSelector: {}
  cohortName: ai-teams
  resourceGroups:
    - coveredResources: ["nvidia.com/gpu"]
      flavors:
        - name: h100
          resources:
            - name: nvidia.com/gpu
              # Lo nuestro, más lo que otros no usan ahora mismo.
              nominalQuota: 64
              borrowingLimit: 32
  preemption:
    reclaimWithinCohort: Any
    withinClusterQueue: LowerPriority
```

El préstamo es lo que hace soportables las cuotas. Sin él, cada equipo guarda sus GPU y la mitad duermen. Con él, las paradas se usan, y cuando vuelve el dueño, `reclaimWithinCohort` se las quita a quien las tenía prestadas. Ese trabajo vuelve a la cola y sigue desde su último checkpoint, si lo tiene. Así que la regla es: quien corre en GPU prestadas, guarda a menudo.

## Slurm: el mismo problema, veinte años antes

Los centros de supercomputación tenían esto resuelto mucho antes de que existiera Kubernetes. Slurm es su respuesta, y mucha gente que entrena modelos viene de ahí. Piden los recursos así:

```bash title="train.sh"
#!/bin/bash
#SBATCH --partition=gpu
#SBATCH --nodes=4
#SBATCH --gres=gpu:8
#SBATCH --ntasks-per-node=8
#SBATCH --time=48:00:00

srun python train.py --checkpoint-dir /shared/finetune
```

Casi cada palabra tiene traducción:

| Slurm | Kueue | Qué cambia |
| --- | --- | --- |
| Partición | ClusterQueue + ResourceFlavor | Cuota por tipo de hardware, no una lista fija de nodos |
| `sbatch` | Un Job con la etiqueta de la cola | |
| Asignación en bloque | Admisión de todo o nada | Slurm lo hizo siempre; en Kubernetes hay que añadirlo |
| Fairshare | Cohorts y reparto justo | Quien ha usado mucho últimamente va detrás |
| Plugin de topología | Planificación según la topología | Los dos intentan dejar el trabajo bajo el mismo switch |
| Backfill | `BestEffortFIFO` | Se parecen, y no son lo mismo |

En esa última fila es donde más aprendí.

## Backfill no es «dejar pasar a los pequeños»

En la tercera opción del simulador, el trabajo C se cuela en las GPU libres sin retrasar a B. Slurm puede prometerlo gracias a una línea: `--time`. Sabe que el trabajo en marcha acaba como tarde a las seis, así que *reserva* los nodos para el grande a las seis, y solo deja entrar a los que ya se habrán ido.

Kueue no te pregunta cuánto va a durar tu trabajo. Su estrategia por defecto, `BestEffortFIFO`, deja que los pequeños adelanten a uno que no cabe, y ya está. Llena bien el clúster. Pero si no dejan de llegar trabajos pequeños, puede que el grande nunca vea sus GPU libres a la vez.

La alternativa, `StrictFIFO`, no deja adelantar a nadie: el grande está a salvo, y hay GPU paradas mientras espera. Eliges cuál de los dos problemas prefieres. Las prioridades y la expulsión (*preemption*) ayudan con el primero.

> [!IMPORTANT]
> Admitir no es colocar. Kueue comprueba que hay *cuota* para 32 GPU, no que estén libres en nodos completos. Solo con cuotas, un clúster fragmentado puede admitir un trabajo cuyos pods luego no caben. La planificación según la topología cierra ese hueco.

```quiz
La gráfica de ocupación marca 100 % y ningún entrenamiento avanza. ¿Qué sospechas?
- Que las GPU están rotas
+ Que varios trabajos retienen parte de lo que necesitan y esperan el resto
- Que los trabajos necesitan más memoria
> Asignada no es lo mismo que trabajando. La admisión en bloque existe para que nadie retenga GPU mientras espera a otros.

¿Qué decide Kueue y qué le deja al scheduler de Kubernetes?
- Kueue elige los nodos y el scheduler arranca los contenedores
- Kueue sustituye al scheduler para los pods con GPU
+ Kueue decide si el trabajo empieza y en qué hardware; el scheduler elige cada nodo
> Es una puerta. Cuando el trabajo la cruza, sus pods se planifican como cualquier otro.

¿Por qué puede Slurm colar un trabajo pequeño sin retrasar al grande?
- Porque los pequeños tienen más prioridad
+ Porque cada trabajo declara su tiempo máximo
- Porque pausa el pequeño cuando el grande está listo
> Con una hora de fin para todo, puede calcular cuándo empezará el grande y dejar entrar solo lo que ya habrá acabado.
```

## Cuál elegiría

Si las GPU ya están en Kubernetes, junto a los servicios que usan los modelos, Kueue: es un controlador más, y funciona con Jobs, Ray y los operadores de entrenamiento. Si el equipo viene de la supercomputación y vive en `sbatch`, Slurm sigue siendo excelente, y no hay ningún mérito en quitárselo. Y hay un camino intermedio, [Slinky](https://github.com/SlinkyProject/slurm-operator), que ejecuta Slurm encima de Kubernetes.

Lo que no haría es lo que parece más sencillo: repartir GPU entre equipos sin ninguna cola. Funciona hasta el día en que llegan dos trabajos grandes a la vez.

## Para seguir leyendo

- [Kueue: ClusterQueue](https://kueue.sigs.k8s.io/docs/concepts/cluster_queue/) — cuotas, cohorts, estrategias y expulsión.
- [Topology-aware scheduling](https://kueue.sigs.k8s.io/docs/concepts/topology_aware_scheduling/) — cómo dejar un trabajo en el mismo rack.
- [De un rack a un nodo con GPU](/blog/gpu-data-center-basics) — qué hay debajo de estas colas, y por qué los trabajos mueren tan a menudo.
