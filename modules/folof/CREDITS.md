# folof credits

## Noise library

Every GLSL chunk in `glsl/noise.ts` is written here from the published maths; no shader code was copied. Each chunk carries its credit in code too, and the noise gallery shows it.

- **Hashes** (`hash`): Jarzynski and Olano, Hash Functions for GPU Rendering (2020) [https://jcgt.org/published/0009/03/02/](https://jcgt.org/published/0009/03/02/).
- **Value noise** (`value`): Lattice value noise; quintic fade from Ken Perlin (2002) [https://mrl.cs.nyu.edu/~perlin/paper445.pdf](https://mrl.cs.nyu.edu/~perlin/paper445.pdf).
- **Perlin (classic)** (`perlin`): Ken Perlin, An Image Synthesizer (1985).
- **Perlin (improved)** (`improved`): Ken Perlin, Improving Noise (2002) [https://mrl.cs.nyu.edu/~perlin/paper445.pdf](https://mrl.cs.nyu.edu/~perlin/paper445.pdf).
- **Simplex 2D/3D/4D** (`simplex`): Ken Perlin (2001); Stefan Gustavson, Simplex noise demystified (2005); idea of webgl-noise by Ashima Arts and Stefan Gustavson (MIT) [https://github.com/stegu/webgl-noise](https://github.com/stegu/webgl-noise).
- **Worley / cellular** (`worley`): Steven Worley, A Cellular Texture Basis Function (1996).
- **fBm and ridged** (`fbm`): F. K. Musgrave, Texturing and Modeling (1994).
- **Domain warp** (`warp`): Inigo Quilez, Domain warping [https://iquilezles.org/articles/warp/](https://iquilezles.org/articles/warp/).
- **Curl noise** (`curl`): Bridson, Hourihan and Nordenstam, Curl-Noise for Procedural Fluid Flow (2007).
- **Loop noise** (`loop`): Periodic sampling of 4D simplex noise (a common technique).

Licences: the papers are cited for their maths only. The simplex layout follows the idea of Ashima Arts and Stefan Gustavson's webgl-noise (MIT), rewritten rather than copied; no third-party code is bundled, so no licence text has to ship.

## Sacred geometry

The sacred-geometry nodes (`sacred.ts`) are written from scratch, but they lean on published maths:

- **Signed distance functions** for the box, octahedron, torus, capsule and the smooth ideas around them: Inigo Quilez, [distance functions](https://iquilezles.org/articles/distfunctions/), and his [tetrahedral normals](https://iquilezles.org/articles/normalsSDF/).
- **Dodecahedron and icosahedron** as the most of a few plane distances (generalized distance functions): Akleman and Chen, *Generalized Distance Functions* (1999), as used widely in shader code.
- **The KIFS fractal** (kaleidoscopic iterated function system: fold, scale, repeat): Knighty's kaleidoscopic IFS posts on Fractal Forums, and Mikael Hvidtfeldt Christensen (Syntopia), [Distance Estimated 3D Fractals](http://blog.hvidtfeldts.net/index.php/2011/06/distance-estimated-3d-fractals-part-i/).
- **The 2D figures** (Seed and Flower of Life, Metatron's Cube, Sri Yantra, vesica piscis, golden spiral, mandala) are traditional and public domain. The Sri Yantra's nine triangles are an approximation drawn for the screen, not a surveyed construction.

## Chrome voxel garden

The voxel shader (`voxel.ts`) is written for folof from a description of a prototype the owner pasted (an isometric chrome voxel field with vines and a grid); none of its code is used. The maths it leans on:

- **Grid traversal** (walking the cells a ray crosses): Amanatides and Woo, *A Fast Voxel Traversal Algorithm for Ray Tracing* (Eurographics 1987).
- **Ray and box** (the slab test): Kay and Kajiya, *Ray Tracing Complex Scenes* (SIGGRAPH 1986).
- **Fresnel** on the chrome: Schlick, *An Inexpensive BRDF Model for Physically-based Rendering* (1994).
