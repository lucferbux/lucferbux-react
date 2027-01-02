---
slug: "/jwt-auth-cookies"
date: "2026-05-26"
title: "JWT authentication: where to keep the token"
kicker: "Full Stack"
excerpt: "localStorage or cookie isn't a matter of taste. Each option leaves you exposed to a different attack."
tags: [full-stack, security, jwt, express]
featuredImage: "/images/banners/jwt-auth-cookies.svg"
---

In the full-stack workshop this is the part that generates the most argument, and rightly so: it's the security decision with the widest consequences in the whole application, and the two usual options expose you to different things.

## What a JWT is and isn't

A JSON Web Token is three Base64url parts separated by dots: header, payload and signature. The surprising part is that **the payload is not encrypted**. It's encoded, which is not the same thing.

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

What the signature guarantees is **integrity**, not confidentiality: nobody can modify the payload without invalidating it, because they don't have the key. Hence the rule: a JWT carries what identifies, never what is secret.

> [!WARNING]
> No full email addresses unless you need them, and certainly no sensitive personal data. Whatever goes in the payload, every holder of the token can read.

```js title="src/auth/tokens.js" {4}
import jwt from "jsonwebtoken";

const token = jwt.sign(
  { sub: user.id, role: user.role },   // the bare minimum
  process.env.JWT_SECRET,
  { expiresIn: "1h", algorithm: "HS256" }
);
```

And when verifying, **pin the algorithm**. Omitting it leaves the choice to the token's own header, which the attacker writes. That has opened a whole family of attacks, starting with `alg: "none"` and libraries that accepted an unsigned token. `jsonwebtoken` rejects that one today, but pinning costs one line:

```js
jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
```

## The two options, and what each exposes you to

**`localStorage`** is convenient: read it with JavaScript, send it in an `Authorization` header. The problem is exactly that — JavaScript reads it. **All** the JavaScript on the page, including whatever arrives through a compromised dependency or an XSS. One malicious script and the token is gone.

**An `httpOnly` cookie** is not reachable from JavaScript, so XSS cannot steal it (it can still send requests from your page while it is open). In exchange, the browser sends it automatically on every request to your domain, including ones another site originated — which is the door CSRF walks through.

| | `localStorage` | `httpOnly` cookie |
| --- | --- | --- |
| **Readable by page scripts** | Yes | No |
| **Sent automatically** | No — you add the header | Yes, on every request to your domain |
| **Exposed to** | XSS steals the token | CSRF rides on it |
| **Mitigation** | Have no XSS, ever, including in dependencies | `sameSite`, plus an anti-CSRF token if you need `none` |

My default is the cookie, because XSS is far more common than CSRF and CSRF has a one-line mitigation:

```js title="src/routes/auth.js" {2,4}
res.cookie("token", token, {
  httpOnly: true,                       // out of JavaScript's reach
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",                      // not sent on cross-site requests
  maxAge: 60 * 60 * 1000,
  path: "/",
});
```

`sameSite: "lax"` stops the cookie being sent on requests originated by another site, except top-level GET navigation. That covers classic form-based CSRF.

```play title="A CSRF attempt against a sameSite=lax cookie"
nodes: evil.example | Browser | Your API
Browser -> evil.example (visit) [Browser = token cookie, lax]: You are logged in to your site, and in another tab you open a page that you should not.
evil.example -> Browser (hidden form) [evil.example = waits]: The page carries a form that submits itself. Its target is your API.
Browser -> Your API (POST, no cookie) [Your API = no token]: Another site started this POST, so the browser sends it without the cookie.
Your API -> Browser (401) [Your API = nothing deleted]: To the API it is a stranger. With `sameSite: "none"` it would have been you.
evil.example -> Browser (link) [evil.example = tries a link]: Second try: a normal link to your site. You click it.
Browser -> Your API (GET + cookie) [Your API = it is you]: `lax` does send the cookie when you navigate. If a `GET` deletes something, it has just been deleted.
```

> [!CAUTION]
> If you need `sameSite: "none"` because the front end is on another site (`app.example.com` and `api.example.com` count as the same one), then you do need an explicit anti-CSRF token. `lax` also assumes no `GET` endpoint changes anything.

## Refresh, and actually signing out

A one-hour token with no renewal forces a fresh login every hour. A thirty-day token is a stolen token that works for thirty days. The usual answer is two tokens:

- **Access token**, short (15 minutes), sent on every request.
- **Refresh token**, long, in its own `httpOnly` cookie scoped with `path: "/api/auth/refresh"` so it never travels on any other request, and **stored in the database**.

That last point is what makes a real sign-out possible. A JWT is valid until it expires: there's no way to invalidate it, because the server keeps nothing. If the refresh token *is* in the database, signing out is deleting that row, and the access token expires on its own in fifteen minutes.

```play title="Login, refresh and logout: who holds what"
nodes: Browser | API | Database
Browser -> API (login) [Browser = email, password]: The password travels once. From here on, cookies do the work.
API -> Database (refresh) [Database = refresh token]: The API signs an access token and keeps nothing of it. It does save the refresh token.
API -> Browser (2 cookies) [Browser = access + refresh]: Two `httpOnly` cookies: access lasts 15 minutes, refresh much longer.
Browser -> API (orders + access) [API = checks signature]: A normal request. Only the access cookie travels: the path of the other one keeps it at home.
Browser -> API (orders + access) [Browser = expired + refresh; API = answers 401]: 15 minutes later, the same request fails. The user has not noticed anything yet.
Browser -> API (refresh) [API = has the refresh]: The client calls `/api/auth/refresh`, the only path where that cookie is sent.
API -> Database (still there) [API = found the row]: This is the only time the database has a say. If you had deleted the row, it would end here.
API -> Browser (new access) [Browser = access + refresh; API =]: Another 15 minutes, and the client repeats the request that failed.
API -> Database, Browser (logout) [Database = no tokens; Browser = no cookies]: Sign-out deletes the row and both cookies. A copied access token still works until it expires.
```

The refresh endpoint is where the database earns its place: a token that isn't in the table gets nothing.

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

And signing out is deleting the rows:

```js title="src/routes/auth.js" {2}
app.post("/api/auth/logout", requireAuth, async (req, res) => {
  await RefreshToken.deleteMany({ userId: req.user.sub });
  res.clearCookie("token", { path: "/" });
  res.clearCookie("refresh", { path: "/api/auth/refresh" });
  res.sendStatus(204);
});
```

## The middleware, and the mistake nearly everyone makes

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
> **Authentication is not authorization.** `requireAuth` tells you who someone is, not what they're entitled to.

An endpoint that checks the token but not ownership lets any valid user read any other user's data:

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

Returning 404 rather than 403 is deliberate: a 403 confirms the resource exists.

```quiz
An employee leaves and you delete their refresh tokens. Their laptop is still open. What can it do?
- Nothing from that moment
+ Use the API until the access token expires
- Renew one last time
> The API checks the signature of the access token, not the database. That is why it lasts 15 minutes and not a day.

You move the token from `localStorage` to an `httpOnly` cookie. What does a script injected in your page lose?
- Any way to call your API
- Nothing, it can read both
+ The chance to take the token away
> It can still make requests from the page while it is open. What it cannot do is copy the token and use it from another machine for as long as it lasts.

`GET /api/account/unsubscribe` changes data, and your cookie is `sameSite: "lax"`. Is it safe from CSRF?
+ No, a link is enough
- Yes, `lax` covers every cross-site request
- Yes, because a GET has no body
> `lax` lets the cookie through when someone follows a link. Anything that changes data goes in a POST, PUT or DELETE.
```

## The minimum

Pinned signing algorithm, no secrets in the payload, `httpOnly` + `secure` + `sameSite` cookie, refresh token in the database so you can revoke, and resource ownership inside the query. That covers most of what breaks in an ordinary application, and none of the five takes more than ten minutes.
