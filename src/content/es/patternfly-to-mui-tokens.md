---
slug: "/patternfly-to-mui-tokens"
date: "2026-10-12"
title: "Dos sistemas de diseño, una sola fuente de verdad"
kicker: "Arquitectura"
excerpt: "El mismo módulo tenía que verse nativo en dos productos con sistemas de diseño distintos. La salida no fue mantener dos temas, sino generar uno a partir del otro."
tags: [arquitectura, sistemas de diseño, patternfly, mui, tooling]
featuredImage: "/images/banners/patternfly-to-mui-tokens.svg"
---

Este trabajo es de finales de 2024 y vive en abierto en
[`mod-arch-library`](https://github.com/opendatahub-io/mod-arch-library).

## El problema

Un módulo de interfaz que se despliega en dos sitios. En uno, el producto usa
PatternFly y todo lo que hay alrededor es PatternFly. En el otro, el proyecto
comunitario usa Material UI y todo lo que hay alrededor es MUI. El módulo es el
mismo en ambos, y en los dos tiene que parecer que siempre estuvo ahí.

```mermaid title="One module, two hosts"
flowchart TB
  M["UI module"]
  M --> H1["Product<br/>PatternFly everywhere"]
  M --> H2["Community project<br/>Material UI everywhere"]
```

Las salidas obvias son todas malas:

- **Mantener dos ramas del módulo.** Se separan en la segunda semana.
- **Envolver todo en componentes propios.** Acabas con un tercer sistema de
  diseño que no se parece a ninguno de los dos y que hay que mantener tú.
- **Elegir uno y que en el otro se note.** Es la opción honesta y la que todo el
  mundo quiere evitar, porque un módulo que desentona parece de peor calidad
  aunque funcione mejor.

## Lo que se hizo

Separar las **decisiones** de diseño de su **implementación**.

Un sistema de diseño tiene dos capas que solemos confundir. Abajo están las
decisiones: cuál es el gris de un texto secundario, cuánto separa un espaciado
medio, qué radio tiene una tarjeta, cómo escala la tipografía. Arriba están los
componentes que las usan. La capa de abajo es la que de verdad define el aspecto
de un producto, y es sorprendentemente pequeña.

```mermaid title="The two layers of a design system"
flowchart TB
  PF["PatternFly components<br/>replaceable, not shared"] -- "consumes" --> T
  MUI["MUI components<br/>replaceable, not shared"] -- "consumes" --> T
  T[("Decisions<br/>colours · spacing · radii<br/>type scale · shadows")]
```

Así que esa capa pasa a ser un fichero: un JSON de tokens con los valores de
PatternFly, declarado como el origen único. Y un script genera a partir de él el
objeto de tema que MUI espera.

```mermaid title="One source, one derived artifact"
flowchart LR
  S[("pf-tokens-SSOT.json<br/>source")] --> G["generate-mui-theme<br/>script"] --> T["MUI theme<br/>derived, never edited"]
  S --> PF["PatternFly host<br/>uses the values as-is"]
```

El origen son las propias variables de PatternFly, capturadas como datos:

```json title="mod-arch-kubeflow/style/pf-tokens-SSOT.json"
{
  "components": {
    "_index": {
      "--pf-v6-c-about-modal-box--BackgroundColor": "var(--pf-t--global--background--color--floating--default)",
      "--pf-v6-c-about-modal-box__brand--PaddingBlockStart": "var(--pf-t--global--spacer--2xl)",
      "--pf-v6-c-about-modal-box__brand--PaddingInlineEnd": "var(--pf-t--global--spacer--xl)"
    }
  }
}
```

El tema de MUI no se edita nunca. Es un artefacto, como un bundle. Si alguien
quiere cambiar un color, lo cambia en los tokens y regenera; si lo cambia en el
tema, el siguiente `generate` se lo borra, que es exactamente lo que debe pasar.

## Por qué esta dirección y no la contraria

Podría haberse hecho al revés: tokens neutros y dos temas derivados. Es más
elegante sobre el papel y peor en la práctica, por un motivo aburrido: uno de
los dos sistemas es el del producto, y el producto manda. Si los tokens son
neutros, cada actualización de PatternFly obliga a traducir sus cambios a tu
vocabulario intermedio. Si los tokens *son* los de PatternFly, actualizar es
copiar un fichero.

```mermaid title="Symmetric on paper, asymmetric in practice"
flowchart TB
  subgraph pf["Option B — PatternFly is the source"]
    P[("PatternFly tokens")] --> PM["MUI theme"]
    PFR2["PatternFly release"] -. "copy a file" .-> P
  end
  subgraph neutral["Option A — neutral tokens"]
    N[("Neutral tokens")] --> NP["PatternFly theme"]
    N --> NM["MUI theme"]
    PFR1["PatternFly release"] -. "translate every change" .-> N
  end
```

> Elegir un origen asimétrico cuando la realidad es asimétrica ahorra una capa de
> traducción permanente. La simetría bonita se paga todos los meses.

## Lo que no se traduce

Esta es la parte que la gente espera que funcione y no funciona, y conviene
decirlo pronto.

**Los tokens se traducen bien.** Colores, espaciados, radios, pesos
tipográficos, sombras: son valores, y un valor es portable.

**Los componentes no.** PatternFly y MUI no tienen el mismo catálogo, y donde
coinciden no coinciden del todo. Un `Select` no se comporta igual, una tabla no
tiene las mismas densidades, los diálogos gestionan el foco de forma distinta.
Intentar mapear componente a componente es volver a la opción del envoltorio
universal por la puerta de atrás.

**Las decisiones de densidad tampoco.** Los dos sistemas asumen cosas distintas
sobre cuánta información cabe en una pantalla, y eso no está en ningún token:
está repartido entre los paddings por defecto de treinta componentes.

| Capa | ¿Viaja entre los dos? | Por qué |
| --- | --- | --- |
| **Tokens** | Sí | Son valores, y un valor es portable |
| **Componentes** | No | Catálogos distintos; donde coinciden, se comportan distinto |
| **Densidad** | No | Vive en los paddings por defecto de treinta componentes, no en un token |

Así que la regla acabó siendo: comparten los valores, no las piezas. El módulo
se escribe una vez con la librería de la plataforma en la que está, y lo que
viaja entre las dos es el vocabulario visual.

## El detalle que lo hace sostenible

Un script que genera un fichero necesita una comprobación que falle cuando el
fichero generado no coincide con su origen. Sin eso, alguien edita el derivado
—con toda la buena intención, para arreglar algo un viernes— y el sistema deja
de tener un origen único sin que nadie se entere hasta meses después.

```play title="Un cambio en el origen y un atajo un viernes"
nodes: Developer | CI
nodes: Tokens | Generator | MUI theme
Developer -> Tokens (new blue) [Tokens = new blue; MUI theme = old blue]: El camino bueno: el color se cambia en el fichero de tokens, el único que editan las personas.
Generator -> MUI theme (write) [MUI theme = new blue]: El script lee los tokens y vuelve a escribir el tema. Los dos ficheros van en el mismo commit.
CI -> Generator (regenerate) [CI = no diff, passes]: CI hace lo mismo y compara. Lo que sale es lo que había en el commit.
Developer -> MUI theme (hand edit) [MUI theme = patched by hand; CI =]: Viernes: un color se ve mal y alguien lo arregla directamente en el tema. En pantalla queda perfecto.
CI -> Generator (regenerate) [CI = diff, fails]: CI regenera desde los tokens y el parche desaparece. `git diff` no está vacío, así que el pipeline se para.
Developer -> Tokens (same fix) [Tokens = fixed]: El mismo arreglo, ahora en el origen. Cuesta un minuto más.
Generator -> MUI theme (write) [MUI theme = fixed; CI = no diff, passes]: El tema vuelve a ser derivado y CI se queda tranquilo. Quien lo regenere la próxima vez no perderá nada.
```

En CI son dos líneas: regenerar y fallar si el árbol ha cambiado:

```bash title="CI step"
node scripts/generate-mui-theme.mjs
git diff --exit-code   # non-zero if the derived file was hand-edited
```

> [!IMPORTANT]
> Es el mismo patrón que `npm ci` frente a `npm install`, o que un `--check` en un
> formateador: **lo que importa no es poder generar, es poder detectar que lo
> generado está obsoleto.**

## Lo que me llevo

Que «un sistema de diseño» no es una librería de componentes. La librería es la
parte visible y reemplazable; el sistema son las decisiones, y esas caben en un
JSON. Cuando tuvimos que cruzar una frontera entre dos productos, lo único que
pudo cruzarla fue precisamente eso.

```quiz
En el producto con MUI, las tablas del módulo se ven demasiado apretadas. ¿Lo arregla un token de espaciado nuevo?
- Sí: la densidad está hecha de espaciados
+ Por sí solo, no
- Sí, si además mapeas cada componente a su equivalente
> La densidad está repartida entre los paddings por defecto de cada componente. Un token cambia un valor, no cómo lo usan treinta componentes.

Alguien corrige un color directamente en el tema generado. ¿Qué debería pararlo?
- Un comentario al principio del fichero
- La revisión de código
+ Un paso de CI que regenere y compare
> En pantalla el cambio se ve bien, así que una persona lo deja pasar. Una comparación no se cansa un viernes.

¿Por qué no usar tokens neutros y derivar los dos temas?
+ Habría que traducir cada versión del producto
- MUI no acepta tokens neutros
- Dos temas generados no se pueden comprobar en CI
> Funciona, pero uno de los dos sistemas manda. Si el origen es su propio vocabulario, actualizar es copiar un fichero.
```
