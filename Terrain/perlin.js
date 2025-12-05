/**
 * Advanced Seeded Perlin Noise Implementation
 * Improved algorithm with better gradient distribution and multiple noise types
 */

class PerlinNoise {
    constructor(seed = 42) {
        this.seed = seed;
        this.permutation = this.generatePermutation();
        this.p = new Array(512);
        for (let i = 0; i < 512; i++) {
            this.p[i] = this.permutation[i & 255];
        }

        // Precompute gradients for better quality
        this.gradients = this.generateGradients();
    }

    // Improved seeded random using mulberry32
    mulberry32(seed) {
        return function () {
            let t = seed += 0x6D2B79F5;
            t = Math.imul(t ^ t >>> 15, t | 1);
            t ^= t + Math.imul(t ^ t >>> 7, t | 61);
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }

    // Generate permutation table with improved randomness
    generatePermutation() {
        const random = this.mulberry32(this.seed);
        const perm = [];
        for (let i = 0; i < 256; i++) {
            perm[i] = i;
        }

        // Fisher-Yates shuffle
        for (let i = 255; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            [perm[i], perm[j]] = [perm[j], perm[i]];
        }

        return perm;
    }

    // Generate unit circle gradients for smoother noise
    generateGradients() {
        const random = this.mulberry32(this.seed + 1000);
        const grads = [];
        for (let i = 0; i < 256; i++) {
            const angle = random() * Math.PI * 2;
            grads[i] = [Math.cos(angle), Math.sin(angle)];
        }
        return grads;
    }

    // Improved smoothstep (quintic interpolation)
    fade(t) {
        return t * t * t * (t * (t * 6 - 15) + 10);
    }

    lerp(a, b, t) {
        return a + t * (b - a);
    }

    // Dot product with gradient
    dotGrad(hash, x, y) {
        const grad = this.gradients[hash & 255];
        return grad[0] * x + grad[1] * y;
    }

    // Helper to get positive modulo (handles negative numbers correctly)
    mod(n, m) {
        return ((n % m) + m) % m;
    }

    // Core 2D Perlin noise - handles large coordinates
    noise2D(x, y) {
        // Use floor for grid cell, keeping fractional part for interpolation
        const xi = Math.floor(x);
        const yi = Math.floor(y);

        // Get positive indices in permutation table
        const X = this.mod(xi, 256);
        const Y = this.mod(yi, 256);

        // Fractional position within cell
        const xf = x - xi;
        const yf = y - yi;

        const u = this.fade(xf);
        const v = this.fade(yf);

        const aa = this.p[this.p[X] + Y];
        const ab = this.p[this.p[X] + ((Y + 1) & 255)];
        const ba = this.p[this.p[(X + 1) & 255] + Y];
        const bb = this.p[this.p[(X + 1) & 255] + ((Y + 1) & 255)];

        const x1 = this.lerp(this.dotGrad(aa, xf, yf), this.dotGrad(ba, xf - 1, yf), u);
        const x2 = this.lerp(this.dotGrad(ab, xf, yf - 1), this.dotGrad(bb, xf - 1, yf - 1), u);

        return this.lerp(x1, x2, v);
    }

    // Simplex-style noise (faster and better for large maps)
    simplexNoise2D(x, y) {
        const F2 = 0.5 * (Math.sqrt(3) - 1);
        const G2 = (3 - Math.sqrt(3)) / 6;

        const s = (x + y) * F2;
        const i = Math.floor(x + s);
        const j = Math.floor(y + s);

        const t = (i + j) * G2;
        const X0 = i - t;
        const Y0 = j - t;
        const x0 = x - X0;
        const y0 = y - Y0;

        let i1, j1;
        if (x0 > y0) { i1 = 1; j1 = 0; }
        else { i1 = 0; j1 = 1; }

        const x1 = x0 - i1 + G2;
        const y1 = y0 - j1 + G2;
        const x2 = x0 - 1 + 2 * G2;
        const y2 = y0 - 1 + 2 * G2;

        const ii = i & 255;
        const jj = j & 255;

        let n0 = 0, n1 = 0, n2 = 0;

        let t0 = 0.5 - x0 * x0 - y0 * y0;
        if (t0 >= 0) {
            t0 *= t0;
            n0 = t0 * t0 * this.dotGrad(this.p[ii + this.p[jj]], x0, y0);
        }

        let t1 = 0.5 - x1 * x1 - y1 * y1;
        if (t1 >= 0) {
            t1 *= t1;
            n1 = t1 * t1 * this.dotGrad(this.p[ii + i1 + this.p[jj + j1]], x1, y1);
        }

        let t2 = 0.5 - x2 * x2 - y2 * y2;
        if (t2 >= 0) {
            t2 *= t2;
            n2 = t2 * t2 * this.dotGrad(this.p[ii + 1 + this.p[jj + 1]], x2, y2);
        }

        return 70 * (n0 + n1 + n2);
    }

    // Fractal Brownian Motion with improved parameters
    fbm(x, y, octaves = 8, lacunarity = 2.0, persistence = 0.5, amplitude = 1.0) {
        let value = 0;
        let maxValue = 0;
        let freq = 1;
        let amp = amplitude;

        for (let i = 0; i < octaves; i++) {
            value += amp * this.noise2D(x * freq, y * freq);
            maxValue += amp;
            amp *= persistence;
            freq *= lacunarity;
        }

        return value / maxValue;
    }

    // Ridged multifractal for mountain ranges
    ridgedNoise(x, y, octaves = 6, lacunarity = 2.0, gain = 0.5) {
        let value = 0;
        let weight = 1;
        let freq = 1;

        for (let i = 0; i < octaves; i++) {
            let signal = this.noise2D(x * freq, y * freq);
            signal = 1.0 - Math.abs(signal);
            signal *= signal;
            signal *= weight;
            weight = Math.min(1, Math.max(0, signal * gain));
            value += signal * Math.pow(freq, -1);
            freq *= lacunarity;
        }

        return value * 1.25 - 1;
    }

    // Billowy noise for clouds/soft terrain
    billowyNoise(x, y, octaves = 6) {
        let value = 0;
        let freq = 1;
        let amp = 1;
        let maxValue = 0;

        for (let i = 0; i < octaves; i++) {
            value += amp * Math.abs(this.noise2D(x * freq, y * freq));
            maxValue += amp;
            amp *= 0.5;
            freq *= 2;
        }

        return value / maxValue;
    }

    // Domain warping for organic continent shapes
    warpedNoise(x, y, warpStrength = 0.5, octaves = 6) {
        const warpX = this.fbm(x + 0.0, y + 0.0, 4);
        const warpY = this.fbm(x + 5.2, y + 1.3, 4);

        const warpX2 = this.fbm(x + 4.0 * warpX + 1.7, y + 4.0 * warpY + 9.2, 4);
        const warpY2 = this.fbm(x + 4.0 * warpX + 8.3, y + 4.0 * warpY + 2.8, 4);

        return this.fbm(
            x + warpStrength * warpX2,
            y + warpStrength * warpY2,
            octaves
        );
    }

    // Voronoi/Cellular noise for biome variation - handles large coordinates
    voronoiNoise(x, y) {
        const xi = Math.floor(x);
        const yi = Math.floor(y);

        let minDist = 999;
        let minDist2 = 999;

        for (let xo = -1; xo <= 1; xo++) {
            for (let yo = -1; yo <= 1; yo++) {
                const cellX = xi + xo;
                const cellY = yi + yo;
                // Use mod helper for proper large coordinate handling
                const hashX = this.mod(cellX, 256);
                const hashY = this.mod(cellY, 256);
                const hash = this.p[(this.p[hashX] + hashY) & 255];

                const px = cellX + (hash / 255);
                const py = cellY + (this.p[hash] / 255);

                const dist = Math.sqrt((x - px) ** 2 + (y - py) ** 2);

                if (dist < minDist) {
                    minDist2 = minDist;
                    minDist = dist;
                } else if (dist < minDist2) {
                    minDist2 = dist;
                }
            }
        }

        return minDist2 - minDist;
    }

    // Combined terrain noise for realistic elevation
    terrainNoise(x, y) {
        // Base continental shapes with domain warping
        const continents = this.warpedNoise(x * 0.5, y * 0.5, 0.6, 6) * 0.6;

        // Mid-frequency terrain features
        const terrain = this.fbm(x * 2, y * 2, 6) * 0.25;

        // Mountain ridges
        const ridges = this.ridgedNoise(x * 3, y * 3, 5) * 0.15;

        // Fine detail
        const detail = this.fbm(x * 8, y * 8, 4) * 0.05;

        return continents + terrain + Math.max(0, ridges) + detail;
    }
}

window.PerlinNoise = PerlinNoise;
