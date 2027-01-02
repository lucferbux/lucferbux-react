---
slug: "/gpu-data-center-basics"
date: "2027-01-02"
title: "From a rack to a GPU node: the data centre a software engineer should know"
kicker: "Infrastructure"
excerpt: "How a server with no operating system becomes a Kubernetes node, why it has four networks, and the square root that says how often to save a training job."
tags: [gpu, infrastructure, bare-metal, networking, training, kubernetes]
featuredImage: "/images/banners/gpu-data-center-basics.svg"
---

I come from the software side. For me a node was something that appeared in `kubectl get nodes`. But in AI infrastructure the abstraction leaks everywhere: the cable a GPU hangs from affects how fast you train, and a card that breaks in the middle of the night affects your bill.

So I've been studying what's underneath. I don't run a data centre, and this isn't a guide to building one. It's the part I think anyone who runs models on top should know.

## The computer inside the computer

First surprise: a server has another, tiny one inside. It's called the **BMC**, it has its own processor, its own network port, and it's on for as long as there's power, even if the server is off.

It makes sense when you think about it. How do you install an operating system on a machine that hasn't got one, and that nobody is going to walk up to with a USB stick? You ask the BMC: power on, boot from this image, show me the console.

On top of that, [Metal3](https://metal3.io) makes physical servers into Kubernetes objects. You declare a `BareMetalHost`, and a controller does the rest:

```play title="A physical server becomes a node"
nodes: Operator | Metal3 | BMC
nodes: Server | Switch | Kubernetes
Operator -> Metal3 (register) [Metal3 = Registering]: Someone declares the server: the address of its BMC and the credentials. To Kubernetes it is one more object with its desired state.
Metal3 -> BMC (power on) [BMC = on; Metal3 = Inspecting]: The BMC turns the server on and boots a tiny Linux that lives only in memory.
Server -> Metal3 (inventory) [Server = 8 GPUs, 8 NICs; Metal3 = Available]: That Linux counts processors, GPUs and disks, and notes which switch port each cable goes to. The server joins the pool of free ones.
Metal3 -> Server (write the image) [Metal3 = Provisioning; Server = OS installed]: When someone needs a node, the system image is written to the disk.
Operator -> Switch (move the port) [Switch = customer network]: Its cables are moved to the network of whoever will use it. They aren't touched: the switch's configuration changes.
Server -> Kubernetes (join) [Kubernetes = node, no GPUs]: The kubelet starts and registers. The node exists, but Kubernetes doesn't see its GPUs yet.
Kubernetes -> Server (GPU Operator) [Kubernetes = 8 GPUs ready; Metal3 = Provisioned]: The GPU Operator installs the driver and announces the cards. Now there is something to schedule on.
```

It's a reconcile loop, with fans. Taking a server out of service is the same idea backwards, and more delicate: whoever used it was root on real hardware. Deleting the `Node` isn't enough. You have to wipe the disks, reset the GPUs, move the ports back and check that nobody changed the firmware.

## One server, four networks

The second surprise was counting cables. A GPU server usually has four kinds of network, and the useful question about each is who can reach it:

| Network | What it's for | Who should reach it |
| --- | --- | --- |
| **Management** | The BMC: power, console | Only whoever runs the hardware |
| **Provisioning** | Installing the system | The provider, during installation |
| **Data** | The API, storage, the internet | The customer |
| **GPU fabric** | GPUs of different servers talking to each other | The customer, and only among their own servers |

And a rule I liked for its clarity: **if the customer is root, the wall can't be inside the server**. Any firewall you set up in there, they can take down. Isolation goes in the switch, where they have no access.

### Why the GPU fabric is separate

GPUs talk to each other at two very different speeds. Inside an H100 server they use NVLink, at about 900 GB/s per GPU. To get out to another server, each one has a network card of about 50 GB/s. That's eighteen times less.

That number explains decisions that looked arbitrary from above:

- Splitting *each layer* of a model over several GPUs makes them talk constantly, so they have to be in the same server.
- Splitting by *groups of layers*, or training with copies of the model, talks less and can cross the network.
- That's why a job with two halves in distant racks is slower with exactly the same GPUs, and why [the queues](/blog/gpu-scheduling-kueue-slurm) care about topology.

The fabric itself has a neat trick, *rails*: card number 3 of every server goes to the same switch. As GPUs with the same number are the ones that talk most, they're one hop apart.

## With enough machines, something is always broken

This is the part that changed my mind the most. Meta published what happened while it trained Llama 3 405B on 16,384 GPUs: in 54 days there were [419 unexpected interruptions](https://arxiv.org/abs/2407.21783). One every three hours. Just over half were a GPU or its memory.

These aren't bad machines. Share those stops out and each GPU is responsible for one every five years or more. But there are sixteen thousand, and the job stops when *any* of them does. The time between failures is divided by the number of parts.

So the question isn't how to avoid failures. It's how much you lose with each one, and that depends on when you last saved.

```sim checkpoint title="How often to save"
Move "Save every" and look for the top of the curve. Then go from 8 GPUs to 16,384 and see how far the best point moves. It assumes one failure for every 50,000 GPU-hours, about what those Llama 3 figures give, and 15 minutes to restart.
```

Saving has a cost, because the GPUs stop. Not saving has another, because you repeat what was lost. The best point is where both are equal, and it has a formula from the seventies, **Young's**:

```text
best interval = √(2 × time to save × time between failures)
```

I like the square root because of what it says about where to put the effort. Making the save four times faster lets you save twice as often and halves what you lose to both. That's why large systems copy the state to the CPU's memory in seconds, carry on training, and write it to disk in the background.

And when saving is already cheap, what's left is the restart: detecting the failure, replacing the node, loading the state. With a spare machine already on and tested, that's minutes. Without one, it's however long it takes somebody to wake up.

```quiz
A customer had root access to a physical server and gives it back. What is missing if you only delete the `Node` from Kubernetes?
- Nothing: with the node gone there is no access
+ Wiping disks and GPU memory, moving its network back and checking the firmware
- Restarting it before giving it to someone else
> The `Node` is a record in a database. What the customer touched is on the hardware, and firmware survives a restart and a reinstall.

Where do you put the isolation between two customers who each have whole servers?
- In each server's firewall
- In Kubernetes NetworkPolicies
+ In the switch configuration
> Root can change anything inside the server, and that includes the other two. They can't touch the switch.

You double the number of GPUs in a job. What happens to the best interval between checkpoints?
- It stays the same, because saving takes the same time
- It is cut in half
+ It gets about 30% shorter
> The time between failures is halved, and the interval goes with its square root: 1 ÷ √2 ≈ 0.71.
```

## What I take from this

I still don't know how to run a data centre, and I respect the people who do a lot more now. But three ideas have stayed with me for everyday work:

- A node is the end of a long process, not the beginning. When one takes twenty minutes to appear, it isn't "the cloud being slow".
- Topology isn't a detail for the network team. It decides which splits of a model make sense.
- At large scale, recovering quickly is worth more than failing rarely.

The last one applies just as well to software with no GPU in it.

## Further reading

- [The Llama 3 Herd of Models](https://arxiv.org/abs/2407.21783) — section 3.3 covers infrastructure and failures, with numbers.
- [Revisiting Reliability in Large-Scale ML Research Clusters](https://arxiv.org/abs/2410.21680) — what breaks, and how often, in two real clusters.
- [Metal3: host states](https://book.metal3.io/bmo/state_machine.html) — the state machine of a physical server.
- [NVIDIA GPU Operator](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/index.html) — everything a GPU needs before Kubernetes can see it.
