---
slug: "/jwt-auth-cookies"
date: "2026-05-26"
title: "Autenticación con JWT: dónde guardar el token"
kicker: "Full Stack"
excerpt: "localStorage o cookie no es una cuestión de gusto. Cada opción te deja expuesto a un ataque distinto."
tags: [full-stack, seguridad, jwt, express]
featuredImage: "/images/banners/jwt-auth-cookies.svg"
---

En el taller de full stack esta es la parte donde más discusión hay, y con razón: es la decisión de seguridad con más consecuencias de toda la aplicación, y las dos opciones habituales te dejan expuesto a cosas distintas.

## Qué es y qué no es un JWT

Un JSON Web Token son tres partes en Base64url separadas por puntos: cabecera, payload y firma. La parte que sorprende es que **el payload no está cifrado**. Está codificado, que no es lo mismo.

```mermaid title="header.payload.signature"
flowchart LR
  subgraph open["Base64url — anyone can read"]
    H["Header<br/>alg: HS256"]
    P["Payload<br/>sub · role · exp"]
  end
  subgraph sealed["Needs the secret"]
    S["Signature<br/>HMAC of header.payload"]
  end
  H --> S
  P --> S
  K[("JWT_SECRET<br/>server only")] --> S
```

```js {3}
// Anyone holding the token can read this
const [, payload] = token.split(".");
console.log(JSON.parse(Buffer.from(payload, "base64url").toString()));
// { sub: "user_123", role: "admin", exp: 1790000000 }
```

Lo que la firma garantiza es **integridad**, no confidencialidad: nadie puede modificar el payload sin invalidarla, porque no tiene la clave. De ahí la regla: en un JWT va lo que identifica, nunca lo que es secreto.

> [!WARNING]
> Nada de correos completos si no hace falta, y desde luego nada de datos personales sensibles. Lo que metas en el payload lo puede leer cualquiera que tenga el token.

```js title="src/auth/tokens.js" {4}
import jwt from "jsonwebtoken";

const token = jwt.sign(
  { sub: user.id, role: user.role },   // the bare minimum
  process.env.JWT_SECRET,
  { expiresIn: "1h", algorithm: "HS256" }
);
```

Y al verificar, **fija el algoritmo**. Omitirlo le deja la elección a la cabecera del propio token, que la escribe el atacante. De ahí ha salido una familia entera de ataques, empezando por `alg: "none"` y librerías que aceptaban un token sin firmar. `jsonwebtoken` ya rechaza ese caso, pero fijarlo cuesta una línea:

```js
jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
```

## Las dos opciones, y a qué te expone cada una

**`localStorage`** es cómodo: lo lees con JavaScript y lo mandas en una cabecera `Authorization`. El problema es exactamente eso — lo lee JavaScript. **Todo** el JavaScript de la página, incluido el que entre por una dependencia comprometida o por un XSS. Un solo script malicioso y el token se va.

**Una cookie `httpOnly`** no es accesible desde JavaScript, así que un XSS no puede robarla (sí puede mandar peticiones desde tu página mientras está abierta). A cambio, el navegador la envía sola en cada petición a tu dominio, incluidas las que origina otro sitio — que es la puerta del CSRF.

| | `localStorage` | Cookie `httpOnly` |
| --- | --- | --- |
| **La leen los scripts de la página** | Sí | No |
| **Se envía sola** | No — añades tú la cabecera | Sí, en cada petición a tu dominio |
| **Expuesta a** | Un XSS roba el token | Un CSRF se aprovecha de ella |
| **Mitigación** | No tener nunca un XSS, tampoco en las dependencias | `sameSite`, y un token anti-CSRF si necesitas `none` |

Mi elección por defecto es la cookie, porque el XSS es mucho más frecuente que el CSRF y el CSRF tiene una mitigación de una línea:

```js title="src/routes/auth.js" {2,4}
res.cookie("token", token, {
  httpOnly: true,                       // out of JavaScript's reach
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",                      // not sent on cross-site requests
  maxAge: 60 * 60 * 1000,
  path: "/",
});
```

`sameSite: "lax"` bloquea el envío de la cookie en peticiones originadas por otro sitio, salvo navegación de nivel superior con GET. Eso cubre el CSRF clásico por formulario.

```play title="Un intento de CSRF contra una cookie sameSite=lax"
nodes: evil.example | Browser | Your API
Browser -> evil.example (visit) [Browser = token cookie, lax]: Tienes la sesión abierta en tu sitio, y en otra pestaña abres una página que no deberías.
evil.example -> Browser (hidden form) [evil.example = waits]: La página lleva un formulario que se envía solo. Su destino es tu API.
Browser -> Your API (POST, no cookie) [Your API = no token]: Este POST lo ha iniciado otro sitio, así que el navegador lo manda sin la cookie.
Your API -> Browser (401) [Your API = nothing deleted]: Para la API es un desconocido. Con `sameSite: "none"` habrías sido tú.
evil.example -> Browser (link) [evil.example = tries a link]: Segundo intento: un enlace normal a tu sitio. Haces clic.
Browser -> Your API (GET + cookie) [Your API = it is you]: `lax` sí manda la cookie cuando navegas. Si un `GET` borra algo, acaba de borrarse.
```

> [!CAUTION]
> Si necesitas `sameSite: "none"` porque el front está en otro sitio (`app.example.com` y `api.example.com` cuentan como el mismo), entonces sí hace falta un token anti-CSRF explícito. Y `lax` da por hecho que ningún endpoint `GET` cambia nada.

## El refresh y el cierre de sesión

Un token de una hora sin renovación obliga a volver a iniciar sesión cada hora. Un token de treinta días es un token robado que sirve treinta días. La salida habitual son dos tokens:

- **Access token**, corto (15 minutos), el que se envía en cada petición.
- **Refresh token**, largo, guardado en su propia cookie `httpOnly` con `path: "/api/auth/refresh"` para que no viaje en ninguna otra petición, y **almacenado en base de datos**.

Ese último punto es el que hace posible cerrar sesión de verdad. Un JWT es válido hasta que expira: no hay forma de invalidarlo, porque el servidor no guarda nada. Si el refresh token sí está en base de datos, cerrar sesión es borrar esa fila, y el access token caduca solo en quince minutos.

```play title="Login, refresh y logout: quién tiene cada cosa"
nodes: Browser | API | Database
Browser -> API (login) [Browser = email, password]: La contraseña viaja una vez. A partir de aquí trabajan las cookies.
API -> Database (refresh) [Database = refresh token]: La API firma un access token y no guarda nada de él. El refresh token sí lo guarda.
API -> Browser (2 cookies) [Browser = access + refresh]: Dos cookies `httpOnly`: la de access dura 15 minutos; la de refresh, mucho más.
Browser -> API (orders + access) [API = checks signature]: Una petición normal. Sólo viaja la cookie de access: la otra se queda en casa por su `path`.
Browser -> API (orders + access) [Browser = expired + refresh; API = answers 401]: Quince minutos después, la misma petición falla. El usuario todavía no ha notado nada.
Browser -> API (refresh) [API = has the refresh]: El cliente llama a `/api/auth/refresh`, la única ruta a la que se manda esa cookie.
API -> Database (still there) [API = found the row]: Es el único momento en que la base de datos tiene voz. Si hubieras borrado la fila, se acabaría aquí.
API -> Browser (new access) [Browser = access + refresh; API =]: Otros 15 minutos, y el cliente repite la petición que había fallado.
API -> Database, Browser (logout) [Database = no tokens; Browser = no cookies]: Cerrar sesión borra la fila y las dos cookies. Un access token copiado sigue sirviendo hasta que caduca.
```

El endpoint de refresh es donde la base de datos se gana el sitio: un token que no está en la tabla no obtiene nada.

```js title="src/routes/auth.js" {3-5}
app.post("/api/auth/refresh", async (req, res) => {
  // String(): cookie-parser turns "j:{...}" cookies into objects, and { $ne: null } matches any row
  const sent = String(req.cookies?.refresh ?? "");
  const stored = await RefreshToken.findOne({ token: sent });
  if (!stored || stored.expiresAt < new Date()) return res.sendStatus(401);

  const user = await User.findById(stored.userId);
  const token = jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, {
    expiresIn: "15m",
    algorithm: "HS256",
  });
  res.cookie("token", token, { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
  res.sendStatus(204);
});
```

Y cerrar sesión es borrar las filas:

```js title="src/routes/auth.js" {2}
app.post("/api/auth/logout", requireAuth, async (req, res) => {
  await RefreshToken.deleteMany({ userId: req.user.sub });
  res.clearCookie("token", { path: "/" });
  res.clearCookie("refresh", { path: "/api/auth/refresh" });
  res.sendStatus(204);
});
```

## El middleware, y el error que casi todo el mundo comete

```js title="src/middleware/requireAuth.js" {6}
export function requireAuth(req, res, next) {
  const token = req.cookies?.token;
  if (!token) return res.sendStatus(401);

  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });
    next();
  } catch {
    // Don't distinguish "expired" from "bad signature" to the outside.
    res.sendStatus(401);
  }
}
```

> [!IMPORTANT]
> **Autenticar no es autorizar.** `requireAuth` te dice quién es, no a qué tiene derecho.

Un endpoint que comprueba el token pero no la propiedad del recurso deja que cualquier usuario válido lea los datos de cualquier otro:

```diff title="src/routes/orders.js"
- // Wrong
- app.get("/api/orders/:id", requireAuth, async (req, res) =>
-   res.json(await Order.findById(req.params.id))
- );
+ // Right: ownership is part of the query
+ app.get("/api/orders/:id", requireAuth, async (req, res) => {
+   const order = await Order.findOne({ _id: req.params.id, userId: req.user.sub });
+   if (!order) return res.sendStatus(404);
+   res.json(order);
+ });
```

Devolver 404 en lugar de 403 es deliberado: un 403 confirma que el recurso existe.

```quiz
Un empleado se va y borras sus refresh tokens. Su portátil sigue abierto. ¿Qué puede hacer?
- Nada desde ese momento
+ Usar la API hasta que caduque el access token
- Renovar una última vez
> La API comprueba la firma del access token, no la base de datos. Por eso dura 15 minutos y no un día.

Pasas el token de `localStorage` a una cookie `httpOnly`. ¿Qué pierde un script inyectado en tu página?
- Cualquier forma de llamar a tu API
- Nada, puede leer las dos
+ La posibilidad de llevarse el token
> Puede seguir haciendo peticiones desde la página mientras está abierta. Lo que no puede es copiar el token y usarlo desde otra máquina mientras dure.

`GET /api/account/unsubscribe` cambia datos y tu cookie es `sameSite: "lax"`. ¿Está a salvo de un CSRF?
+ No, basta con un enlace
- Sí, `lax` cubre cualquier petición de otro sitio
- Sí, porque un GET no lleva cuerpo
> `lax` deja pasar la cookie cuando alguien sigue un enlace. Todo lo que cambie datos va en un POST, PUT o DELETE.
```

## Lo mínimo

Firma con algoritmo fijado, payload sin secretos, cookie `httpOnly` + `secure` + `sameSite`, refresh token en base de datos para poder revocar, y propiedad del recurso dentro de la consulta. Con eso cubres la mayor parte de lo que se rompe en una aplicación normal, y ninguna de las cinco cosas cuesta más de diez minutos.
