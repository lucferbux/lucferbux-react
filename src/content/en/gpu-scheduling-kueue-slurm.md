---
slug: "/gpu-scheduling-kueue-slurm"
date: "2027-01-02"
title: "Queues for GPUs: what Kueue and Slurm know that Kubernetes doesn't"
kicker: "Kubernetes"
excerpt: "The default scheduler places pods one at a time, and with training jobs that can leave every GPU taken and none working. Gang admission, quotas, backfill, and a dictionary between two worlds."
tags: [kubernetes, gpu, kueue, slurm, training, scheduling]
featuredImage: "/images/banners/gpu-scheduling-kueue-slurm.svg"
---

The Kubernetes scheduler was built for services. A web application with three replicas where only two fit is a web application that works, a bit short of room. So it makes sense to place each pod as soon as there's space for it.

A training job isn't like that. With 32 processes that exchange results at every step, 31 are worth the same as none. And there the good habit of placing whatever fits becomes a trap.

## Every GPU taken, none of them working

Two jobs of 12 GPUs each, and a small one of 4, on a cluster with 16:

```sim gang title="Three ways to share out 16 GPUs"
Press Play with "Pod by pod" and watch where it stops. Then try the other two. Faded colours are GPUs that are reserved but not working.
```

The first case is a textbook deadlock. What worries me about it is how it looks from outside: no errors, no pods crashing, and an occupancy chart at 100%. The most expensive cluster in the company, full and doing nothing.

The way out is called **gang scheduling**: a job goes in whole or it stays out. And once you accept that, you need something the scheduler doesn't have, which is a *queue*. "Not yet" becomes a valid answer, and someone has to remember who was first.

## Kueue: a gate in front of the scheduler

[Kueue](https://kueue.sigs.k8s.io/) doesn't replace the Kubernetes scheduler. It stands in front of it. Kueue decides **whether** a job may start and on **what kind** of hardware; the usual scheduler still decides on **which node**.

The trick it uses is simple. Jobs in Kubernetes have a `suspend` field. Kueue makes sure they arrive suspended, and releases them when their turn comes.

```play title="A job's life with Kueue"
nodes: You | Job | Kueue
nodes: ClusterQueue | Scheduler | GPU nodes
You -> Job (create) [Job = suspended]: You create a normal Job with one extra label: the name of the queue. Kueue suspends it on arrival, so no pod exists yet.
Kueue -> ClusterQueue (Workload) [Kueue = 4 pods, 32 GPUs; ClusterQueue = 24 of 64 free]: Kueue adds up what the whole job needs and puts it in the queue. It needs 32 and there are 24 free.
ClusterQueue [Kueue = waiting]: It waits holding nothing. Those 24 GPUs stay free for someone who can use them.
ClusterQueue [ClusterQueue = 40 of 64 free]: Another team's job ends, and now all of it fits.
Kueue -> Job (admit) [ClusterQueue = 8 of 64 free; Job = running; Kueue = admitted]: Quota is reserved for the four pods at once, the hardware type is written on them, and the job is released.
Job -> Scheduler (4 pods) [Scheduler = picks nodes]: From here on this is the Kubernetes you already know. The pods exist, and the scheduler looks for a node for each.
Scheduler -> GPU nodes (bind) [GPU nodes = 4 × 8 GPUs]: They all fit, because someone checked before letting them in.
```

There are five objects, and they confused me until I gave each one a question:

| Object | The question it answers | Who creates it |
| --- | --- | --- |
| **ResourceFlavor** | What kinds of hardware are there? | Administrator |
| **ClusterQueue** | How much may this team use of each? | Administrator |
| **Cohort** | Who lends to whom what they don't use? | Administrator |
| **LocalQueue** | Which door do I knock on from my namespace? | Administrator |
| **Workload** | What does this job need, all together? | Kueue |

For whoever submits the job, all of that comes down to one label:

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

And the administrator's side says how much there is, and how much may be borrowed:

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
              # Ours, plus what others are not using right now.
              nominalQuota: 64
              borrowingLimit: 32
  preemption:
    reclaimWithinCohort: Any
    withinClusterQueue: LowerPriority
```

Borrowing is what makes quotas bearable. Without it, each team guards its GPUs and half of them sleep. With it, idle GPUs get used, and when the owner comes back, `reclaimWithinCohort` takes them from whoever borrowed them. That job goes back to the queue and resumes from its last checkpoint, if it has one. So the rule is: whoever runs on borrowed GPUs saves often.

## Slurm: the same problem, twenty years earlier

Supercomputing centres had this solved long before Kubernetes existed. Slurm is their answer, and many people who train models come from there. They ask for resources like this:

```bash title="train.sh"
#!/bin/bash
#SBATCH --partition=gpu
#SBATCH --nodes=4
#SBATCH --gres=gpu:8
#SBATCH --ntasks-per-node=8
#SBATCH --time=48:00:00

srun python train.py --checkpoint-dir /shared/finetune
```

Almost every word has a translation:

| Slurm | Kueue | What changes |
| --- | --- | --- |
| Partition | ClusterQueue + ResourceFlavor | Quota by type of hardware, not a fixed list of nodes |
| `sbatch` | A Job with the queue label | |
| Gang allocation | All-or-nothing admission | Slurm always did it; in Kubernetes it has to be added |
| Fairshare | Cohorts and fair sharing | Whoever used a lot lately goes behind |
| Topology plugin | Topology-aware scheduling | Both try to keep the job under the same switch |
| Backfill | `BestEffortFIFO` | They look alike, and they aren't the same |

That last row is where I learned the most.

## Backfill isn't "let the small ones through"

In the simulator's third option, job C slips into the free GPUs without delaying B. Slurm can promise that because of one line: `--time`. It knows that the running job ends at six at the latest, so it *reserves* the nodes for the big job at six, and lets in only those that will be gone by then.

Kueue doesn't ask you how long your job will take. Its default strategy, `BestEffortFIFO`, lets smaller jobs overtake one that doesn't fit, and that's all. It fills the cluster well. But if small jobs keep arriving, the big one may never see its GPUs free at the same time.

The alternative, `StrictFIFO`, doesn't let anyone overtake: the big job is safe, and there are idle GPUs while it waits. You choose which of the two problems you prefer. Priorities and preemption help with the first.

> [!IMPORTANT]
> Admission isn't placement. Kueue checks that there is *quota* for 32 GPUs, not that they are free in complete nodes. With plain quotas, a fragmented cluster can admit a job whose pods then don't fit. Topology-aware scheduling closes that gap.

```quiz
The occupancy chart says 100% and no training is making progress. What do you suspect?
- The GPUs are broken
+ Several jobs hold part of what they need and wait for the rest
- The jobs need more memory
> Allocated is not the same as working. Gang admission exists so that nobody holds GPUs while waiting for others.

What does Kueue decide, and what does it leave to the Kubernetes scheduler?
- Kueue picks the nodes, and the scheduler starts the containers
- Kueue replaces the scheduler for GPU pods
+ Kueue decides whether the job starts and on what hardware; the scheduler picks each node
> It is a gate. Once the job goes through, its pods are scheduled like any others.

Why can Slurm let a small job through without delaying the big one?
- Because small jobs have higher priority
+ Because every job declares its maximum time
- Because it pauses the small job when the big one is ready
> With an end time for everything, it can work out when the big job will start, and only let in what will have finished by then.
```

## Which one I'd choose

If the GPUs are already in Kubernetes, along with the services that use the models, Kueue: it's one more controller, and it works with Jobs, Ray and the training operators. If the team comes from supercomputing and lives in `sbatch`, Slurm is still excellent, and there's no virtue in taking it away from them. And there's a middle way, [Slinky](https://github.com/SlinkyProject/slurm-operator), which runs Slurm on top of Kubernetes.

What I wouldn't do is what seems simplest: share GPUs among teams with no queue at all. It works until the day two big jobs arrive at once.

## Further reading

- [Kueue: ClusterQueue](https://kueue.sigs.k8s.io/docs/concepts/cluster_queue/) — quotas, cohorts, strategies and preemption.
- [Topology-aware scheduling](https://kueue.sigs.k8s.io/docs/concepts/topology_aware_scheduling/) — keeping a job in the same rack.
- [From a rack to a GPU node](/blog/gpu-data-center-basics) — what's under these queues, and why jobs die so often.
