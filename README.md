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
- **`Q` / `E`** o **doble pulsación `A` / `D`**: **Giro acrobático 360° (barrel roll)** con estelas e inercia en la capa.
- **`C`**: planear con las alas extendidas.
- **Clic derecho + arrastrar** (o modo *Órbita*): inspeccionar al mapache y la libélula en 360°.
- **Botón inferior (Parámetros)**: cambia preajustes atmosféricos (*Hora Dorada*, *Mediodía*, *Atardecer*, *Crepúsculo*), elevación solar, exposición, bloom, **rayos volumétricos**, densidad/cobertura/calidad de nubes, longitud del pelaje, viento en la capa, velocidad, efectos de cámara, islas flotantes, **dragón celestial**, modo de cámara y audio ambiental procedural.

## Estructura del código

- `src/main.js` — `WebGPURenderer`, `RenderPipeline` (Bloom + rayos solares volumétricos ocluidos por profundidad 3D + aberración cromática de sprint + viñeta dinámica), detección de hardware y bucle principal.
- `src/raccoon.js` — Mapache antropomórfico con **lentes de aviador** (latón envejecido, remaches, correa de cuero y cristal traslúcido curvo), antifaz carbón, ojos avellana empotrados, orejas con física de resorte-amortiguador, pelaje peinado TSL de 22 capas, riendas dinámicas y cola anillada de 7 segmentos.
- `src/cape.js` — **Capa imperial multicapa (4 paños Verlet independientes)**: manto principal de terciopelo jacquard morado oscuro (4.45 m) con emblema estelar y triple ribete metálico dorado, esclavina festoneada de 5 puntas, dos cintas de seda independientes, cuello alto, hombreras con gemas amatista, cadenas y física turbulenta multi-octava (ráfagas, ondas S, rizos oblicuos y aleteo Kármán).
- `src/skyDragon.js` — **Dragón celestial gigante** (~60 m de largo, ~70 m de envergadura) con escamas iridiscentes zafiro-esmeralda, alas venadas cosidas entre falanges con translucidez solar (SSS), cuerpo/cuello/cola continuos y estela de chispas etéreas surcando los cielos en amplios ochos.
- `src/dragonfly.js` — Libélula joya iridiscente, ojos compuestos con pseudopupila óptica, montura con petate, 6 patas conectadas, abdomen de 10 segmentos y 4 alas de punta redondeada con venación Voronoi.
- `src/floatingIslands.js` — Islas flotantes ocasionales con borde césped-roca sellado, acantilados estratificados, árboles mecidos por viento, arcos/cristales, rocas satélite y cascadas animadas en TSL.
- `src/skyAndClouds.js` — Cielo Rayleigh/Mie, **rayos crepusculares 3D volumétricos** con proyección solar coherente, doble capa de cirros altos y nubes volumétricas con multi-dispersión Beer-Powder de 2 octavas.
- `src/noise3d.js` — Textura 3D *Perlin-Worley* (`64³`) y textura anisotrópica de mechones peinados (`512²`).
- `src/environment.js` — Iluminación HDR (`PMREMGenerator`), sombras `PCFShadowMap`, luz de contorno, rebote esmeralda y térmicas.
- `src/particles.js` — Motas doradas, estelas de vórtice, trazos radiales de sprint, niebla de nube y chispas iridiscentes.
- `src/flightController.js` — Física de vuelo, toneles 360°, sprint reactivo y cámara dinámica con FOV punch y dutch-angle.
- `src/audio.js` — Audio ambiental procedural (viento, rugido de sprint, whoosh de giro, alas, campanas de isla y resonancia armónica del dragón).
- `src/ui.js` — Botón minimalista inferior y panel desplegable compacto de parámetros.
