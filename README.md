# Mapache y Libélula — Cielos Volumétricos

Juego aéreo estilizado-realista desarrollado con **Three.js `0.188.0` (`three/webgpu`, `three/tsl` y `THREE.RenderPipeline`)** y **Vite 8**. Utiliza **WebGPU** de forma nativa cuando el navegador lo soporta y cambia automáticamente a **WebGL 2** con el mismo código de shaders TSL.

## Requisitos en tu PC

- **Node.js** 18 o superior (recomendado 20/22).
- Navegador moderno actualizado (Chrome, Edge, Brave, Safari o Firefox) con WebGPU o WebGL 2.

## Cómo ejecutar el proyecto en tu PC

1. Descomprime el archivo `.zip` en una carpeta.
2. Haz doble clic en `iniciar.bat` (en Windows) o ejecuta en terminal:

```bash
npm install
npm run dev
```

3. Abre la dirección local que te muestre la terminal en tu navegador (por ejemplo `http://localhost:5173`).

## Controles

- **Ratón** o **`WASD` / Flechas**: dirigir el vuelo suavemente.
- **`Shift` / `Espacio` / clic izq. sostenido**: **Sprint** con golpe de cámara, FOV dinámico y aberración cromática radial.
- **`F` / clic izq. rápido**: **Lanzar hechizo rúnico morado** desde el grimorio flotante (runas giratorias, rayos eléctricos y chispas mágicas).
- **`R`** (o en *Parámetros → Grabación Full HD*): **Grabar vídeo Full HD** en **`16:9` (`1920×1080`)** o **`9:16` (`1080×1920`)** a **30 o 60 FPS** (MP4 H.264 / WebM VP9 automático, sin HUD en el archivo exportado y con audio ambiental si está activo).
- **`Q` / `E`** o **doble pulsación `A` / `D`**: **Giro acrobático 360° (barrel roll)** con estelas e inercia en la capa.
- **`C`**: planear con las alas extendidas.
- **Clic derecho + arrastrar** (o modo *Órbita*): inspeccionar al mapache y la libélula en 360°.
- **Botón inferior (Parámetros)**: cambia preajustes atmosféricos (*Hora Dorada*, *Mediodía*, *Atardecer*, *Crepúsculo*), elevación solar, exposición, bloom, **rayos volumétricos**, densidad/cobertura/calidad de nubes, longitud del pelaje, viento en la capa, velocidad, efectos de cámara, **grabación Full HD (16:9 / 9:16)**, islas flotantes, **dragón celestial**, modo de cámara y audio ambiental procedural.

## Estructura del código

- `src/main.js` — `WebGPURenderer`, `RenderPipeline` (rayos solares volumétricos ocluidos por profundidad 3D + Bloom + aberración cromática de sprint + **filtro cinematográfico estilizado** con split-tone cálido/frío, vibrance, curva S fílmica y pulso arcano), precalentado de shaders, gobernador adaptativo y bucle principal.
- `src/recorder.js` — **Grabador Full HD directo del canvas**: `16:9` (`1920×1080`) o `9:16` (`1080×1920`), `30`/`60` FPS, alto bitrate (12/16 Mbps), selección automática de MP4 H.264 o WebM VP9/VP8, pista de audio opcional, vista previa ajustada sin deformar y descarga automática.
- `src/grimoire.js` — **Grimorio arcano flotante y hechizos morados**: posicionado junto al pecho/pata izquierda sin tapar cara ni orejas, páginas que se voltean sin atravesar cubiertas, glifos flotantes, anillo levitador, triple círculo rúnico contrarrotativo de alto contraste (con base índigo anti-lavado y onda expansiva), cono de luz frontal, rayos eléctricos ramificados acotados al recorrido, estela de cometa y halo violeta ligero.
- `src/raccoon.js` — Mapache antropomórfico con **ojos estilizados expresivos** (aro limbal, iris castaño-miel radial, doble catchlight), **lentes de aviador** (latón envejecido, remaches, correa de cuero y cristal traslúcido curvo), orejas con física de resorte-amortiguador, pelaje peinado TSL de 22 capas suavizado (con mipmaps y contraluz violeta reactivo al hechizo), riendas dinámicas y cola anillada de 7 segmentos.
- `src/cape.js` — **Capa imperial multicapa fluida (4 paños Verlet independientes)**: manto principal de terciopelo jacquard morado oscuro (4.45 m) con emblema estelar y triple filigrana dorada, esclavina festoneada de 5 puntas, dos cintas de seda serpentinas, cuello alto, hombreras con gemas amatista, cadenas y física sedosa multi-octava.
- `src/skyDragon.js` — **Dragón celestial gigante** (~60 m de largo, ~70 m de envergadura) con escamas iridiscentes zafiro-esmeralda, alas venadas cosidas entre falanges con translucidez solar (SSS), cuerpo/cuello/cola continuos y estela de chispas etéreas surcando los cielos en amplios ochos.
- `src/dragonfly.js` — Libélula joya iridiscente (con mallas estáticas congeladas y destello violeta reactivo al grimorio), ojos compuestos con pseudopupila óptica, montura con petate, 6 patas conectadas, abdomen de 10 segmentos y **4 alas ampliadas** con un único material físico compartido, venación Voronoi y contraluz solar translúcido.
- `src/floatingIslands.js` — **Islas flotantes santuario** con acantilados estratificados fundidos bajo un borde musgoso continuo, árboles multicapa estilo Ghibli, pinos, arcos en ruinas con faroles, santuarios de cristal levitante con anillo orbital y cristales menores asentados sobre la altura real de la pradera (`grassSurfaceY`), lianas con racimos de hojas, mini-islotes escarpados y cascadas animadas con bruma cruzada 3D.
- `src/skyAndClouds.js` — Cielo Rayleigh/Mie con **estrellas de cenit en crepúsculo/atardecer**, **rayos crepusculares 3D volumétricos** con ruido azul `IGN`, doble capa de cirros altos y nubes volumétricas con multi-dispersión Beer-Powder, rebote celeste y *culling* por distancia.
- `src/noise3d.js` — Textura 3D *Perlin-Worley* (`64³`) y textura anisotrópica de mechones peinados (`512²` con mipmaps trilineales).
- `src/environment.js` — Iluminación HDR (`PMREMGenerator` con caché instantánea por atmósfera), sombras `PCFShadowMap` acopladas al tamaño real del shadow map, luz de contorno, rebote esmeralda y térmicas con geometría compartida.
- `src/particles.js` — Motas doradas, estelas de vórtice, trazos radiales de sprint, niebla de nube y chispas iridiscentes.
- `src/flightController.js` — Física de vuelo, toneles 360°, sprint reactivo y cámara dinámica con FOV punch, dutch-angle y reencuadre vertical automático en `9:16`.
- `src/audio.js` — Audio ambiental procedural (viento, rugido de sprint, whoosh de giro, alas, campanas de isla, resonancia del dragón y hechizo arcano con pulso grave, arpegio cristalino y chisporroteo eléctrico) con salida grabable.
- `src/ui.js` — Botón minimalista inferior y panel desplegable compacto de parámetros (incluye controles de grabación Full HD).
