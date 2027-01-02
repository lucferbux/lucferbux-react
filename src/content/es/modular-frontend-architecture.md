---
slug: "/modular-frontend-architecture"
date: "2026-07-07"
title: "Arquitectura modular en el frontend: qué compensa y qué no"
kicker: "Arquitectura"
excerpt: "Los micro-frontends resuelven un problema organizativo, no técnico. Merece la pena tener claro cuál es antes de adoptarlos."
tags: [arquitectura, micro-frontends, react, kubernetes]
featuredImage: "/images/banners/modular-frontend-architecture.svg"
---

Un monolito de frontend no falla por razones técnicas. Falla cuando ocho equipos comparten un repositorio, un pipeline de release y una ventana de despliegue, y cualquiera de ellos puede bloquear a los demás. Si tu problema no es ese, los micro-frontends te van a costar más de lo que te den.

## La señal de que ha llegado el momento

Hay tres síntomas que aparecen juntos:

- Un test en rojo de un equipo bloquea el despliegue de otro que no tocó nada.
- La cadencia de release la marca el equipo más lento, no el producto.
- Añadir una funcionalidad nueva requiere modificar código que no es tuyo.

Lo importante es que ninguno de los tres es un problema de rendimiento o de tamaño de bundle. Son problemas de **acoplamiento organizativo**, y la solución es aislar el ciclo de vida, no el código.

## Lo que hay que decidir primero

Antes de elegir herramienta, hay tres contratos que definen si esto va a funcionar.

**Cuándo se compone.** En build, cada módulo es un paquete npm: sencillo, con tipos compartidos, y con la pega de que publicar requiere rebuild del contenedor. En runtime (Module Federation, import maps) cada módulo se despliega solo, a costa de que los errores de integración aparecen en producción y no en CI.

La pregunta que decide es sencilla: *¿un equipo necesita desplegar sin coordinarse con los demás?* Si la respuesta es no, la composición en build es más barata en todos los sentidos.

```mermaid title="Choosing when composition happens"
flowchart TB
  Q{"Does a team need to deploy<br/>without coordinating?"}
  Q -- "no" --> B["Build time<br/>modules as npm packages"]
  Q -- "yes" --> R["Runtime<br/>Module Federation, import maps"]
  B --> B1["Integration errors caught in CI<br/>publishing rebuilds the container"]
  R --> R1["Each module ships alone<br/>integration errors surface in production"]
```

| | En build | En runtime |
| --- | --- | --- |
| **Desplegar un módulo** | Publicar un paquete y recompilar el contenedor | Desplegar el módulo, nada más |
| **Tipos entre módulos** | Compartidos al compilar | Hace falta un contrato publicado |
| **Errores de integración** | En CI | En producción |
| **Coste** | Bajo | Versionado, tests de contrato, carga en runtime |

**Qué es compartido.** Esto es lo que más problemas da. React, el router y el sistema de diseño tienen que ser *singletons*: dos copias de React en la misma página rompen los hooks, y dos routers compiten por la URL.

```js
// Module Federation: one instance, shared
shared: {
  react: { singleton: true, requiredVersion: "^18.3.0" },
  "react-dom": { singleton: true, requiredVersion: "^18.3.0" },
  "react-router-dom": { singleton: true },
}
```

Todo lo demás debería ser privado de cada módulo. La tentación de compartir utilidades para «no duplicar» es exactamente la que reintroduce el acoplamiento que estabas eliminando.

**Cómo se comunican.** La respuesta aburrida es la correcta: por la URL y por eventos, no por estado compartido. Un módulo que lee el store de otro es un monolito con más pasos.

```ts
// The URL carries what can be bookmarked…
navigate(`/projects/${projectName}/models`);

// …and an event carries what just happened. Nobody imports anybody.
window.dispatchEvent(
  new CustomEvent("project:selected", { detail: { projectName } }),
);
```

## La librería compartida es el producto

Si hay una pieza que decide si esto escala, es la librería común. No por los componentes: por el andamiaje.

Cuando la librería aporta el enrutado, la autenticación, la obtención de datos y el manejo de errores, un módulo nuevo es un `package.json` y una ruta. Cuando no los aporta, cada equipo reimplementa su versión, salen ocho formas distintas de mostrar un error de red, y alguien del equipo de plataforma acaba en cada incorporación.

```mermaid title="Who writes what in a new module"
flowchart LR
  subgraph lib["Common library — written once"]
    direction TB
    L1["Routing"]
    L2["Authentication"]
    L3["Data fetching"]
    L4["Error handling"]
  end
  subgraph mod["New module — written by the team"]
    direction TB
    M1["package.json"]
    M2["Route + screens"]
  end
  lib --> mod
```

> [!TIP]
> La medida real del éxito no es el número de módulos. Es **cuánta gente de plataforma hace falta para añadir uno**. Cuando esa cifra llega a cero, la arquitectura funciona.

## Lo que se paga

Conviene ser honesto sobre el coste, porque no es pequeño.

**El bundle crece.** Aunque compartas React, cada módulo trae sus propias dependencias. Sin un presupuesto de tamaño medido en CI, esto se degrada solo.

**Depurar cruza fronteras.** Un fallo visible en un módulo puede venir de la versión de la librería común que cargó otro. Los source maps y una versión visible en la UI dejan de ser un lujo.

**El versionado se vuelve real.** En un monolito, un cambio incompatible se arregla en el mismo commit. Con módulos desplegados por separado, tienes dos versiones conviviendo en producción y necesitas un periodo de compatibilidad.

**Hacen falta tests de contrato.** Los tests unitarios de cada módulo no dicen nada sobre la integración. Hace falta una capa —tests de contrato, o un smoke end-to-end del contenedor con los módulos reales— que sí lo diga.

```play title="Un campo que cambia de nombre, con los dos módulos en producción"
nodes: Team B CI
nodes: Module B | Module A
Module B -> Module A (project:selected) [Module B = v1; Module A = reads projectName]: B anuncia el proyecto elegido con un evento y A lee `detail.projectName`. Ese campo es un contrato, aunque nadie lo haya escrito.
Team B CI [Team B CI = green]: El equipo B cambia el nombre del campo a `project`. Sus tests unitarios pasan, porque ninguno sabe que A está escuchando.
Team B CI -> Module B (deploy) [Module B = v2, renamed]: B se despliega sin preguntar a nadie. Es justo para lo que se montó esta arquitectura.
Module B -> Module A (project:selected) [Module A = gets undefined]: A se rompe sin haber cambiado ni una línea, y se rompe en producción.
Team B CI -> Module B (deploy) [Module B = v3, sends both]: El arreglo es un periodo de compatibilidad: durante un tiempo el evento lleva el campo viejo y el nuevo.
Module B -> Module A (project:selected) [Module A = works, on project]: A se recupera al momento, y su equipo pasa al campo nuevo cuando le venga bien. Solo entonces puede B quitar el viejo.
Team B CI [Team B CI = red, contract test]: Con un test de contrato que diga qué lee A, el cambio de nombre se habría parado aquí, antes del primer despliegue.
```

## El patrón que mejor ha funcionado

En la plataforma sobre la que trabajo, la combinación que ha resultado sostenible es:

- **Un contenedor delgado**: layout, autenticación, enrutado de primer nivel. Nada de lógica de negocio.
- **Módulos con su propio backend-for-frontend**, cada uno desplegado en su propio pod. Aislar el despliegue del frontend sin aislar el del backend deja el acoplamiento donde estaba.
- **Una librería común versionada** con el andamiaje, no sólo componentes.
- **Un operador de Kubernetes** que decide qué módulos existen en cada instalación, de modo que activar uno es un cambio de configuración y no un rebuild.

```mermaid title="The shape that has held up"
flowchart TB
  subgraph browser["In the browser"]
    C["Thin container<br/>layout · auth · top-level routing"]
    MA["Module A"]
    MB["Module B"]
  end
  subgraph cluster["In the cluster"]
    OP["Kubernetes operator<br/>decides which modules exist"]
    BA["BFF A<br/>own pod"]
    BB["BFF B<br/>own pod"]
  end
  C --> MA
  C --> MB
  MA --> BA
  MB --> BB
  OP -. "enables" .-> BA
  OP -. "enables" .-> BB
```

> [!IMPORTANT]
> Aislar el despliegue del frontend sin aislar el del backend deja el acoplamiento donde estaba. Cada módulo lleva su propio BFF, o no es independiente de verdad.

Esa última pieza es la que convierte «desplegamos juntos» en «se despliegan solos», y es también la que más tarda en construirse.

## La pregunta previa

Antes de todo esto: ¿cuántos equipos tocan hoy el frontend? Si la respuesta es uno o dos, un monolito bien estructurado —con fronteras claras por carpeta y una regla de lint que impida importar a través de ellas— te da casi todas las ventajas sin ninguno de los costes. Y si algún día hacen falta módulos de verdad, esas fronteras son exactamente por donde se corta.

```js title="eslint.config.js"
// A boundary in a monolith: features may not reach into each other.
rules: {
  "no-restricted-imports": ["error", {
    patterns: [{
      group: ["@/features/*/*"],
      message: "Import a feature only through its public index.",
    }],
  }],
}
```

```quiz
Dos equipos comparten el frontend y nadie bloquea a nadie. ¿Qué eliges?
- Module Federation, para estar listos si llegan más equipos
+ Una sola aplicación con fronteras por carpeta y una regla de lint
- Un paquete npm por equipo, compuestos en el build
> El problema que resuelven los módulos todavía no existe. Si llega algún día, cortarás por esas fronteras.

Un módulo necesita saber qué proyecto se ha elegido en otro. ¿De dónde lo lee?
- Del store del otro módulo
- De un store en la librería común
+ De la URL
> Leer el store de otro módulo vuelve a atarlos. La URL es pública, se puede guardar en favoritos y sobrevive a una recarga.

Cambias el nombre de un campo de un evento. Los tests unitarios de los dos módulos pasan. ¿Puedes desplegar?
+ No, ninguno de los dos prueba lo que viaja entre ellos
- Sí, la integración continua está en verde
- Sí, si los dos usan la misma versión de la librería
> Cada uno comprueba su lado. Lo que se rompe está en medio, y ahí solo miran un test de contrato o un smoke con los módulos reales.
```
