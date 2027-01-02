---
slug: "/docker-kubernetes-fullstack"
date: "2026-06-23"
title: "De docker-compose a Kubernetes sin perder el hilo"
kicker: "Full Stack"
excerpt: "El salto no es de sintaxis: es pasar de describir procesos a describir el estado que quieres."
tags: [full-stack, docker, kubernetes, ci-cd]
featuredImage: "/images/banners/docker-kubernetes-fullstack.svg"
---

En el taller, el módulo de contenedores es donde más gente se atasca, y casi siempre por el mismo motivo: intentan traducir `docker-compose.yml` a YAML de Kubernetes línea por línea. No se traduce, porque las dos herramientas responden a preguntas distintas.

## La imagen primero, y que sea pequeña

Antes de Kubernetes, la imagen. El error habitual es una sola etapa que arrastra a producción todo el `node_modules` de desarrollo y el código fuente.

```dockerfile title="api/Dockerfile" {4,18}
# Stage 1: build
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci                    # ci, not install: respects the lockfile
COPY . .
RUN npm run build

# Stage 2: only what is needed to run
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist

# Don't run as root.
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
```

Dos detalles que importan más de lo que parece. `COPY package*.json` **antes** del resto del código hace que la capa de dependencias se reutilice mientras el lockfile no cambie: un cambio en tu código no reinstala nada. Y `USER node` es la diferencia entre una vulnerabilidad de escape de contenedor que te da root y una que no.

```mermaid title="The build stage is discarded; only the runtime stage ships"
flowchart TB
  subgraph build["build stage"]
    B1["npm ci<br/>all dependencies"] --> B2["COPY source"] --> B3["npm run build"]
  end
  subgraph runtime["runtime stage"]
    R1["npm ci --omit=dev"]
    R2["dist/"]
    R3["node dist/server.js<br/>as USER node"]
    R1 --> R3
    R2 --> R3
  end
  B3 -- "COPY --from=build" --> R2
```

Para el front, la etapa final no es Node: es un servidor estático.

```dockerfile title="web/Dockerfile"
# … same build stage as above
FROM nginx:alpine AS runtime
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
```

Con una SPA, ese `nginx.conf` necesita el `try_files` que devuelve `index.html` para cualquier ruta, o el refresco en `/projects` da 404.

```nginx title="web/nginx.conf" {6}
server {
  listen 80;
  root /usr/share/nginx/html;

  location / {
    try_files $uri $uri/ /index.html;
  }
}
```

## compose es para desarrollo

`docker-compose` resuelve «arráncame estos tres procesos juntos en mi portátil». Eso sigue siendo útil y no desaparece:

```yaml title="docker-compose.yml" {7,10-12}
services:
  api:
    build: { context: ./api, target: build }
    command: npm run dev
    volumes: ["./api/src:/app/src"]     # hot reload
    environment: { MONGO_URL: mongodb://db:27017/app }
    depends_on: { db: { condition: service_healthy } }
  db:
    image: mongo:7
    healthcheck:
      test: ["CMD", "mongosh", "--eval", "db.adminCommand('ping')"]
      interval: 5s
```

Ese `healthcheck` con `condition: service_healthy` evita el clásico: la API arranca antes que Mongo, falla la conexión y muere en bucle.

## Kubernetes describe estado, no pasos

Aquí está el cambio mental. En compose dices «ejecuta esto». En Kubernetes declaras «quiero tres réplicas de esta imagen, sanas, accesibles bajo este nombre», y el controlador se encarga de que eso sea verdad, ahora y dentro de un mes.

```play title="Declaras tres pods y semanas después desaparece uno"
nodes: You | API server | ReplicaSet ctrl
nodes: Scheduler | Kubelet | Pods
You -> API server (apply) [API server = wants 3; Pods = none]: Dices lo que quieres: tres réplicas. Es lo último que haces en esta historia.
API server -> ReplicaSet ctrl (watch) [ReplicaSet ctrl = wants 3, sees 0]: El controlador compara lo que quieres con lo que hay.
ReplicaSet ctrl -> API server (create 3) [Pods = 3 pending]: Faltan tres, así que crea tres pods. De momento solo son registros en el API server.
Scheduler -> API server (assign nodes) [Pods = 3 assigned]: El planificador elige un nodo para cada uno.
Kubelet -> Pods (start) [Pods = 3 ready; ReplicaSet ctrl = wants 3, sees 3]: El kubelet de cada nodo arranca sus contenedores. Los dos números coinciden, así que nadie hace nada más.
Kubelet -> Pods (evict) [Pods = 2 ready]: Semanas después un nodo se queda corto de memoria y su kubelet expulsa uno de los pods.
API server -> ReplicaSet ctrl (watch) [ReplicaSet ctrl = wants 3, sees 2]: Es la misma comparación que el primer día. Nadie ha tenido que escribir un caso para «han expulsado un pod».
ReplicaSet ctrl -> API server (create 1) [Pods = 2 ready, 1 pending]: Falta uno, así que crea uno.
Kubelet -> Pods (start) [Pods = 3 ready; ReplicaSet ctrl = wants 3, sees 3]: Vuelve a haber tres, y tú no has tenido ni que enterarte.
```

| | docker-compose | Kubernetes |
| --- | --- | --- |
| **La pregunta que responde** | Arranca estos procesos juntos | Mantén este estado |
| **Dónde** | Una máquina, normalmente la tuya | Un clúster de nodos |
| **Un proceso muere** | La política `restart:`, si la pusiste | El controlador sustituye el pod |
| **Encontrar un servicio** | Su nombre en la red de compose | Un `Service` y su nombre DNS |
| **Configuración** | `environment:` y `.env` | `ConfigMap` y `Secret` |

Las tres piezas mínimas: un Deployment, un Service y el Secret que lee:

```yaml title="base/api.yaml" {12,17-19,21}
apiVersion: apps/v1
kind: Deployment
metadata: { name: api }
spec:
  replicas: 3
  selector: { matchLabels: { app: api } }
  template:
    metadata: { labels: { app: api } }
    spec:
      containers:
        - name: api
          image: registry.example.com/api:1.4.2   # never :latest
          ports: [{ containerPort: 3000 }]
          envFrom:
            - secretRef: { name: api-secrets }
          resources:
            requests: { cpu: 100m, memory: 128Mi }
            limits:   { memory: 256Mi }
          readinessProbe:
            httpGet: { path: /readyz, port: 3000 }    # checks dependencies
          livenessProbe:
            httpGet: { path: /healthz, port: 3000 }   # only the process itself
            initialDelaySeconds: 15
---
apiVersion: v1
kind: Service
metadata: { name: api }
spec:
  selector: { app: api }
  ports: [{ port: 80, targetPort: 3000 }]
```

```mermaid title="What those two documents create"
flowchart TB
  DEP["Deployment api<br/>replicas: 3"] -- "owns" --> RS["ReplicaSet<br/>one per template version"]
  RS -- "creates" --> pods
  subgraph pods["Pods labelled app=api"]
    P1["Pod"]
    P2["Pod"]
    P3["Pod"]
  end
  SVC["Service api<br/>selector: app=api"] -. "routes to ready pods" .-> pods
  SEC[("Secret<br/>api-secrets")] -- "envFrom" --> pods
```

El Deployment nunca ejecuta un pod por sí mismo: es dueño de un ReplicaSet por cada versión de la plantilla, y eso es lo que hace posible un rollback. El Service ni siquiera sabe que existe el Deployment: encuentra los pods por etiqueta.

Una actualización usa las mismas piezas. Cambias la imagen y el Deployment crea un segundo ReplicaSet, y va subiendo el nuevo mientras baja el antiguo. Dos números dentro de `strategy.rollingUpdate` marcan el ritmo: `maxSurge` es cuántos pods puede haber por encima de `replicas`, y `maxUnavailable`, cuántos pueden faltar. Los dos valen 25 % por defecto; el primero se redondea hacia arriba y el segundo hacia abajo, así que con tres réplicas tienes un pod de más y ninguno de menos. Un pod nuevo solo cuenta cuando pasa su readiness probe.

```sim rollout title="Seis réplicas, de v1 a v2"
Recórrelo paso a paso con un pod de más y ninguno de menos. Después pon `maxSurge` a 0 y `maxUnavailable` a 1, y mira el mínimo de pods sirviendo.
```

Cuatro decisiones que ahorran incidentes:

**Nunca `:latest`.** Con una etiqueta móvil, dos réplicas del mismo Deployment pueden estar ejecutando código distinto, y un rollback no tiene a dónde volver.

**`requests` siempre.** Sin ellas el planificador no sabe cuánto necesitas y acaba amontonando pods hasta que el nodo se queda sin memoria.

**`limits` de memoria sí, de CPU con cuidado.** Pasarse de memoria mata el proceso; pasarse de CPU sólo lo ralentiza. Un límite de CPU demasiado bajo produce latencias que parecen un bug de la aplicación.

**`readiness` y `liveness` no son lo mismo.** Readiness decide si te llega tráfico; liveness decide si te reinician. Apuntar liveness a un endpoint que consulta la base de datos es una receta para reinicios en cascada cuando la base de datos va lenta: tu aplicación está viva, sólo está esperando.

| Sonda | Qué pregunta | Cuando falla | A qué apuntarla |
| --- | --- | --- | --- |
| **readiness** | ¿Puede este pod recibir tráfico ahora? | Sale del Service, no se reinicia | Algo que compruebe las dependencias |
| **liveness** | ¿Se ha quedado este proceso colgado para siempre? | Se reinicia el contenedor | Algo que solo responda el propio proceso |

## Configuración y secretos

Lo que cambia entre entornos va fuera de la imagen. La misma imagen debe poder desplegarse en desarrollo y en producción cambiando sólo el `ConfigMap` y el `Secret`. En cuanto construyes una imagen distinta por entorno, has perdido la garantía de que lo que probaste es lo que despliegas.

> [!WARNING]
> Un `Secret` de Kubernetes es Base64, no cifrado. Para el repositorio hace falta algo como Sealed Secrets o un gestor externo.

## Kustomize antes que copiar y pegar

Con tres entornos aparece la tentación de tener tres copias del YAML. Kustomize evita la divergencia: una base común y un parche por entorno.

```text
k8s/
├── base/
│   ├── api.yaml
│   └── kustomization.yaml
└── overlays/
    ├── development/kustomization.yaml
    ├── staging/kustomization.yaml
    └── production/kustomization.yaml
```

```yaml title="overlays/production/kustomization.yaml" {10}
resources: ["../../base"]
patches:
  - patch: |
      - op: replace
        path: /spec/replicas
        value: 5
    target: { kind: Deployment, name: api }
images:
  - name: registry.example.com/api
    newTag: 1.4.2
```

El pipeline de CI sólo tiene que actualizar ese `newTag` y aplicar. Todo lo demás vive en git, y `kubectl diff -k` te dice exactamente qué va a cambiar antes de cambiarlo.

```mermaid title="One base, one patch per environment"
flowchart TB
  B["base/<br/>Deployment + Service"]
  B --> DEV["overlays/development"]
  B --> STG["overlays/staging"]
  B --> PRD["overlays/production<br/>replicas: 5<br/>newTag: 1.4.2"]
  CI["CI pipeline"] -- "kustomize edit set image" --> PRD
  PRD -- "diff -k, then apply -k" --> K[("Cluster")]
```

```bash title="CI deploy step"
cd k8s/overlays/production
kustomize edit set image registry.example.com/api:1.4.3
kubectl diff -k . || [ $? -eq 1 ]   # exits 1 when there are changes, which is not an error
kubectl apply -k .
```

```quiz
La base de datos va lenta, y la liveness probe de tu API hace una consulta. ¿Qué pasa?
- Los pods dejan de recibir tráfico hasta que la base de datos se recupere
+ Kubernetes reinicia pods que funcionaban, en todos los nodos
- Nada, porque el proceso sigue vivo
> Liveness significa «reiníciame». Los reinicios no arreglan la base de datos, y cuando los pods vuelven se conectan todos a la vez.

En el clúster no cabe ni un pod más. Actualizas con `maxSurge: 1` y `maxUnavailable: 0`. ¿Qué pasa?
+ El pod nuevo se queda pendiente, los antiguos siguen sirviendo y la actualización espera
- Kubernetes quita un pod antiguo para hacer sitio
- El API server rechaza la actualización
> No puede quitar un pod antiguo hasta que haya uno nuevo listo, y el nuevo no puede arrancar. Nadie se queda sin servicio, pero la actualización no avanza hasta que haya sitio.

Construyes una imagen para staging y otra para producción, desde el mismo commit. ¿Qué has perdido?
- Nada, el código es el mismo
- Solo tiempo de build
+ La certeza de que lo que probaste es lo que despliegas
> Entre un build y otro puede cambiar una imagen base o una dependencia. Construye una vez y cambia solo el `ConfigMap` y el `Secret`.
```

## El orden que recomiendo

```steps
Imagen: Un build multi-etapa que funciona en local, pequeño y sin root.
Compose: Todo el stack en tu portátil, con healthchecks y recarga en caliente.
Kubernetes: La misma imagen, descrita como estado deseado.
Overlays: Una base y un parche por entorno, desplegados desde CI.
```

Imagen multi-etapa que funcione en local, compose para desarrollar, y sólo entonces Kubernetes. Saltar directo al YAML sin una imagen sólida es depurar dos problemas a la vez, y desde el sitio donde menos información tienes.
