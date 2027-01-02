---
slug: "/owasp-top-10-node-react"
date: "2026-04-14"
title: "OWASP Top 10 en una aplicación Node y React"
kicker: "Seguridad"
excerpt: "Las vulnerabilidades más comunes, con el código concreto que las introduce y el que las arregla."
tags: [seguridad, owasp, node, react]
featuredImage: "/images/banners/owasp-top-10-node-react.svg"
---

El OWASP Top 10 se lee muchas veces como una lista de conceptos abstractos. En una aplicación normal de Node y React, casi todas las categorías se concretan en unas pocas líneas de código muy reconocibles.

> [!NOTE]
> Los números de este artículo son los de la lista de 2021. La edición de 2025 mueve algunos: la configuración insegura pasa a A02, los fallos criptográficos a A04 y la inyección a A05, y los componentes vulnerables entran en A03, los fallos en la cadena de suministro de software. El control de acceso sigue en A01 y la autenticación en A07. El código es el mismo.

## A01 · Control de acceso roto

Es la categoría número uno por frecuencia, y casi siempre tiene la misma forma: el servidor comprueba **que estás autenticado** pero no **que ese recurso sea tuyo**.

```play title="La misma petición, antes y después del arreglo"
nodes: Bob | API | Database
Bob -> API (GET order 42) [Bob = his own token]: Bob ha iniciado sesión y cambia el número de la URL. El pedido 42 es de Alice.
API [API = token is valid]: `requireAuth` le deja pasar, y hace bien: es Bob. Nadie ha preguntado de quién es el pedido.
API -> Database (id 42) [Database = Alice's order]: `findById(42)` lo encuentra. La consulta no sabe que Bob existe.
API -> Bob (200) [Bob = has Alice's data]: No ha habido ningún error ni ninguna línea rara en el log. Le ha bastado con su propia cuenta.
Bob -> API (GET order 42) [Bob = his own token; API = token is valid; Database =]: Misma petición, mismo token, ahora contra la versión corregida.
API -> Database (id 42 and Bob) [Database = no match]: La propiedad forma parte de la consulta, así que el pedido de Alice ni se lee.
API -> Bob (404) [Bob = learns nothing]: Recibe la misma respuesta que con un pedido que no existe.
```

```diff title="src/routes/orders.js"
  app.get("/api/orders/:id", requireAuth, async (req, res) => {
-   // Vulnerable: any authenticated user reads any order
-   const order = await db.orders.findById(req.params.id);
+   // Fixed: ownership is part of the query
+   const order = await db.orders.findOne({
+     _id: req.params.id,
+     userId: req.user.id,
+   });
+   if (!order) return res.sendStatus(404);
    res.json(order);
  });
```

Devolver 404 y no 403 es deliberado: un 403 confirma que el recurso existe.

> [!WARNING]
> **Ocultar un botón en el frontend no es control de acceso.** El cliente es territorio del atacante. Cualquier comprobación que importe tiene que estar en el servidor.

## A03 · Inyección

SQL, NoSQL y comandos del sistema, todos con la misma raíz: concatenar entrada del usuario dentro de algo que luego se interpreta.

```diff
- // Vulnerable
- db.query(`SELECT * FROM users WHERE email = '${email}'`);
+ // Fixed: query and data travel separately
+ db.query("SELECT * FROM users WHERE email = ?", [email]);
```

En MongoDB la inyección tiene una variante que sorprende, porque no hace falta ninguna cadena rara. Si el cuerpo llega como `{"password": {"$ne": null}}`, esto autentica a cualquiera:

```mermaid title="NoSQL injection without a single quote"
flowchart LR
  J["Request body<br/>password: { $ne: null }"] --> Q["findOne({ email, password })"]
  Q --> M{"Mongo reads $ne<br/>as an operator"}
  M --> W["password is not null<br/>— matches any user"]
  J -. "String(password)" .-> S["'[object Object]'<br/>matches nobody"]
```

```diff
- // Vulnerable
- const user = await User.findOne({ email, password });
+ // Fixed: coerce the type before querying
+ const user = await User.findOne({
+   email: String(email),
+   password: String(password),
+ });
```

El ejemplo busca la contraseña en la consulta para que quepa en dos líneas. En un login de verdad buscas al usuario por correo y comparas el hash, como en el apartado A02, más abajo.

La defensa estructural es validar el esquema en el borde, con Zod o Joi, y rechazar lo que no encaje en lugar de intentar limpiarlo:

```js title="src/routes/auth.js" {3-6}
import { z } from "zod";

const Login = z.object({
  email: z.email(),
  password: z.string().min(1).max(200),
});

app.post("/api/auth/login", async (req, res) => {
  const parsed = Login.safeParse(req.body);
  if (!parsed.success) return res.sendStatus(400); // { $ne: null } stops here
  const { email, password } = parsed.data;
  // …
});
```

### XSS en React

React escapa el contenido por defecto, así que el XSS clásico no aplica. Quedan dos huecos:

```jsx
// 1. dangerouslySetInnerHTML — the name is the warning
<div dangerouslySetInnerHTML={{ __html: comment }} />
// If you must render HTML, sanitise first:
<div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(comment) }} />

// 2. User-controlled URLs
<a href={userUrl}>Profile</a>
// javascript:alert(1) executes on click, up to React 18.
// React 19 blocks javascript: URLs, but not a link to a phishing site.
```

Para el segundo caso, valida el protocolo:

```js title="src/utils/safeUrl.js" {4}
function safeUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "#";
  } catch {
    return "#";
  }
}
```

## A02 · Fallos criptográficos

Dos errores que siguen apareciendo: guardar contraseñas con un hash rápido, y comparar secretos con `===`.

```diff
- // Vulnerable: SHA-256 is designed to be fast, which is exactly what you don't want
- const hash = crypto.createHash("sha256").update(password).digest("hex");
+ // Fixed: an algorithm with an adjustable cost
+ const hash = await bcrypt.hash(password, 12);
+ const ok = await bcrypt.compare(password, hash);
```

`bcrypt.compare` además es de tiempo constante. Comparar tokens con `===` filtra información por el tiempo de respuesta; para eso está `crypto.timingSafeEqual`:

```js
import { timingSafeEqual } from "node:crypto";

function sameSecret(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  // timingSafeEqual throws on different lengths, so check that first
  return x.length === y.length && timingSafeEqual(x, y);
}
```

## A05 · Configuración insegura

Lo barato y efectivo, en tres líneas:

```js title="src/app.js" {4-6}
import helmet from "helmet";
import rateLimit from "express-rate-limit";

app.disable("x-powered-by");             // stop advertising the stack
app.use(helmet());                        // security headers
app.use("/api/auth", rateLimit({ windowMs: 15 * 60_000, max: 10 }));
```

El rate limit en los endpoints de autenticación es la diferencia entre una contraseña débil que aguanta y una que cae en una tarde de fuerza bruta.

Y `cors()` sin argumentos permite cualquier origen. Enumera los tuyos:

```diff
- app.use(cors());
+ app.use(cors({ origin: ["https://myapp.com"], credentials: true }));
```

## A07 · Fallos de identificación y autenticación

El debate eterno de dónde guardar el JWT tiene una respuesta razonable: en una cookie, no en `localStorage`.

```js {2,4}
res.cookie("token", jwt, {
  httpOnly: true,   // JavaScript can't read it, so XSS can't steal it
  secure: true,     // HTTPS only
  sameSite: "lax",  // mitigates CSRF
  maxAge: 3600_000,
});
```

`localStorage` es legible por cualquier script de la página, incluido el que entre por una dependencia comprometida. Con `httpOnly` la cookie deja de estar al alcance de JavaScript, a cambio de tener que pensar en CSRF — que es lo que resuelve `sameSite`. El [artículo sobre JWT](/blog/jwt-auth-cookies) recorre los dos ataques.

## A06 · Componentes vulnerables

La categoría más fácil de atender y la más olvidada:

```bash
npm audit
npm audit fix
```

En este mismo sitio, el `npm audit` pasó de 39 vulnerabilidades a cero, y una de ellas venía de un `overrides` que fijaba una versión **vulnerable** de una dependencia transitiva.

> [!CAUTION]
> Mira qué hay en `overrides` antes de dar por bueno el resultado: una cadena de dependencias es tan segura como el pin más antiguo que alguien dejó ahí.

```quiz
Una página interna sólo está enlazada desde el menú de administración, oculto para los demás. ¿Está protegida su API?
- Sí, nadie más conoce la URL
- Sí, si la cookie de sesión es `httpOnly`
+ No, hasta que el servidor compruebe el rol
> El menú está en el navegador, y cualquiera puede llamar a la API sin él. La cookie dice quién eres, no qué puedes hacer.

A un login le llega `{"$ne": null}` como contraseña. ¿Qué arreglo cubre también el próximo valor raro?
+ Un esquema que sólo acepte strings
- Quitar todos los `$` del cuerpo
- Escapar las comillas
> Un esquema dice qué se permite, así que no necesita conocer el ataque. Limpiar es adivinar cada truco, y aquí no había ni una comilla.

Se filtra tu tabla de usuarios. ¿Por qué importa que las contraseñas usaran bcrypt y no SHA-256?
- bcrypt sólo se descifra con tu clave
+ Cada intento le cuesta mucho más al atacante
- Los hashes SHA-256 se pueden revertir
> No se puede revertir ninguno de los dos: el atacante prueba y compara. SHA-256 permite miles de millones de intentos por segundo, y bcrypt es lento a propósito.
```

## Lo mínimo viable

Si sólo puedes hacer cinco cosas: valida la entrada con un esquema en el borde, incluye la propiedad del recurso en la consulta, `helmet` y rate limit en auth, cookies `httpOnly` y `sameSite`, y `npm audit` en CI. Cubre la mayor parte del riesgo real de una aplicación web normal, y todo cabe en una tarde.

```mermaid title="Where each of the five sits"
flowchart TB
  subgraph ci["In CI — before deploy"]
    AD["npm audit<br/>A06"]
  end
  subgraph req["On every request"]
    R(["Incoming request"]) --> RL["Rate limit on /api/auth<br/>A05"]
    RL --> HD["helmet · CORS allow-list<br/>A05"]
    HD --> AU["httpOnly sameSite cookie<br/>A07"]
    AU --> SV["Schema validation<br/>A03"]
    SV --> OW["Ownership in the query<br/>A01"]
    OW --> DB[("Database")]
  end
```
