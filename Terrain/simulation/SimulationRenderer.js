/**
 * SimulationRenderer.js
 * Renders simulation entities (cities, territories, trade routes) on the map
 */

class SimulationRenderer {
    constructor(mapCanvas, overlayCanvas, engine) {
        this.mapCanvas = mapCanvas;
        this.canvas = overlayCanvas;
        this.ctx = overlayCanvas.getContext('2d');
        this.engine = engine;

        // View state (synced with main map)
        this.centerX = 1000;
        this.centerY = 750;
        this.zoom = 1;

        // Visibility toggles
        this.showCities = true;
        this.showTerritories = true;
        this.showTradeRoutes = true;
        this.showLabels = true;

        // City icons
        this.cityIcons = this.createCityIcons();

        // Animation state
        this.animationTime = 0;
    }

    /**
     * Create city icons for different levels
     */
    createCityIcons() {
        const icons = {};
        const sizes = [8, 12, 16, 22]; // Village, Town, City, Metropolis

        for (let level = 1; level <= 4; level++) {
            const size = sizes[level - 1];
            const iconCanvas = document.createElement('canvas');
            iconCanvas.width = size * 2;
            iconCanvas.height = size * 2;
            const ctx = iconCanvas.getContext('2d');

            // Draw based on level
            ctx.save();
            ctx.translate(size, size);

            if (level === 1) {
                // Village - small circle
                ctx.beginPath();
                ctx.arc(0, 0, size * 0.4, 0, Math.PI * 2);
                ctx.fillStyle = '#fff';
                ctx.fill();
                ctx.strokeStyle = '#333';
                ctx.lineWidth = 1.5;
                ctx.stroke();
            } else if (level === 2) {
                // Town - circle with inner dot
                ctx.beginPath();
                ctx.arc(0, 0, size * 0.45, 0, Math.PI * 2);
                ctx.fillStyle = '#fff';
                ctx.fill();
                ctx.strokeStyle = '#333';
                ctx.lineWidth = 2;
                ctx.stroke();
                ctx.beginPath();
                ctx.arc(0, 0, size * 0.15, 0, Math.PI * 2);
                ctx.fillStyle = '#333';
                ctx.fill();
            } else if (level === 3) {
                // City - square with rounded corners
                const s = size * 0.4;
                ctx.beginPath();
                ctx.roundRect(-s, -s, s * 2, s * 2, s * 0.3);
                ctx.fillStyle = '#fff';
                ctx.fill();
                ctx.strokeStyle = '#333';
                ctx.lineWidth = 2;
                ctx.stroke();
            } else {
                // Metropolis - star shape
                const outer = size * 0.5;
                const inner = size * 0.25;
                ctx.beginPath();
                for (let i = 0; i < 6; i++) {
                    const angle = (i * Math.PI) / 3 - Math.PI / 2;
                    const r = i % 2 === 0 ? outer : inner;
                    if (i === 0) {
                        ctx.moveTo(Math.cos(angle) * r, Math.sin(angle) * r);
                    } else {
                        ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
                    }
                }
                ctx.closePath();
                ctx.fillStyle = '#fff';
                ctx.fill();
                ctx.strokeStyle = '#333';
                ctx.lineWidth = 2;
                ctx.stroke();
            }

            ctx.restore();
            icons[level] = iconCanvas;
        }

        return icons;
    }

    /**
     * Update view state from main map
     */
    updateView(centerX, centerY, zoom) {
        this.centerX = centerX;
        this.centerY = centerY;
        this.zoom = zoom;
    }

    /**
     * Handle canvas resize
     */
    handleResize() {
        // Match mapCanvas dimensions
        this.canvas.width = this.mapCanvas.width;
        this.canvas.height = this.mapCanvas.height;
    }

    /**
     * Convert world coordinates to screen coordinates
     */
    worldToScreen(worldX, worldY) {
        const screenX = (worldX - this.centerX) * this.zoom + this.canvas.width / 2;
        const screenY = (worldY - this.centerY) * this.zoom + this.canvas.height / 2;
        return { x: screenX, y: screenY };
    }

    /**
     * Main render function
     */
    render(timestamp) {
        this.animationTime = timestamp || 0;

        const ctx = this.ctx;

        // Clear the overlay canvas
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        // Draw territories first (behind everything)
        if (this.showTerritories) {
            this.renderTerritories(ctx);
        }

        // Draw trade routes
        if (this.showTradeRoutes) {
            this.renderTradeRoutes(ctx);
        }

        // Draw cities on top
        if (this.showCities) {
            this.renderCities(ctx);
        }
    }

    /**
     * Render empire territories as colored overlays
     */
    renderTerritories(ctx) {
        for (const empire of this.engine.empires) {
            const territory = empire.calculateTerritory(this.engine);

            if (territory.length === 0) continue;

            // Parse empire color
            const color = this.hexToRgb(empire.color);

            for (const area of territory) {
                const screen = this.worldToScreen(area.x, area.y);
                const screenRadius = area.radius * this.zoom;

                // Skip if off-screen
                if (screen.x + screenRadius < 0 || screen.x - screenRadius > this.canvas.width ||
                    screen.y + screenRadius < 0 || screen.y - screenRadius > this.canvas.height) {
                    continue;
                }

                // Draw gradient circle for territory
                const gradient = ctx.createRadialGradient(
                    screen.x, screen.y, 0,
                    screen.x, screen.y, screenRadius
                );
                gradient.addColorStop(0, `rgba(${color.r}, ${color.g}, ${color.b}, 0.35)`);
                gradient.addColorStop(0.7, `rgba(${color.r}, ${color.g}, ${color.b}, 0.15)`);
                gradient.addColorStop(1, `rgba(${color.r}, ${color.g}, ${color.b}, 0)`);

                ctx.beginPath();
                ctx.arc(screen.x, screen.y, screenRadius, 0, Math.PI * 2);
                ctx.fillStyle = gradient;
                ctx.fill();

                // Draw border
                ctx.beginPath();
                ctx.arc(screen.x, screen.y, screenRadius * 0.9, 0, Math.PI * 2);
                ctx.strokeStyle = `rgba(${color.r}, ${color.g}, ${color.b}, 0.5)`;
                ctx.lineWidth = 2;
                ctx.setLineDash([5, 5]);
                ctx.stroke();
                ctx.setLineDash([]);
            }
        }
    }

    /**
     * Render trade routes as dashed lines
     */
    renderTradeRoutes(ctx) {
        for (const route of this.engine.tradeRoutes) {
            if (!route.active) continue;

            const path = route.getPath();
            const start = this.worldToScreen(path.x1, path.y1);
            const end = this.worldToScreen(path.x2, path.y2);

            // Skip if entirely off-screen
            if ((start.x < 0 && end.x < 0) || (start.x > this.canvas.width && end.x > this.canvas.width) ||
                (start.y < 0 && end.y < 0) || (start.y > this.canvas.height && end.y > this.canvas.height)) {
                continue;
            }

            // Animated dash offset
            const dashOffset = (this.animationTime / 50) % 20;

            ctx.beginPath();
            ctx.moveTo(start.x, start.y);
            ctx.lineTo(end.x, end.y);

            // Color based on efficiency
            const alpha = 0.3 + path.efficiency * 0.5;
            ctx.strokeStyle = `rgba(255, 200, 50, ${alpha})`;
            ctx.lineWidth = 2 + path.efficiency * 2;
            ctx.setLineDash([6, 4]);
            ctx.lineDashOffset = -dashOffset;
            ctx.stroke();
            ctx.setLineDash([]);
        }
    }

    /**
     * Render cities as icons
     */
    renderCities(ctx) {
        // Sort by y-coordinate for proper layering
        const sortedCities = [...this.engine.cities].sort((a, b) => a.y - b.y);

        for (const city of sortedCities) {
            const screen = this.worldToScreen(city.x, city.y);

            // Skip if off-screen
            const margin = 50;
            if (screen.x < -margin || screen.x > this.canvas.width + margin ||
                screen.y < -margin || screen.y > this.canvas.height + margin) {
                continue;
            }

            // Get icon for city level
            const icon = this.cityIcons[city.level];
            const scale = Math.max(0.5, Math.min(1.5, this.zoom * 0.8));
            const iconWidth = icon.width * scale;
            const iconHeight = icon.height * scale;

            // Draw empire color background
            const empireColor = city.empire ? city.empire.color : '#888888';
            ctx.beginPath();
            ctx.arc(screen.x, screen.y, iconWidth * 0.6, 0, Math.PI * 2);
            ctx.fillStyle = empireColor;
            ctx.fill();

            // Draw icon
            ctx.drawImage(
                icon,
                screen.x - iconWidth / 2,
                screen.y - iconHeight / 2,
                iconWidth,
                iconHeight
            );

            // Draw label if zoomed in enough
            if (this.showLabels && this.zoom >= 0.8) {
                this.renderCityLabel(ctx, city, screen);
            }
        }
    }

    /**
     * Render city name and population label
     */
    renderCityLabel(ctx, city, screen) {
        const labelY = screen.y + city.iconSize * this.zoom * 0.6 + 12;

        // City name
        ctx.font = `bold ${Math.max(10, 12 * this.zoom)}px Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';

        // Text shadow
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillText(city.name, screen.x + 1, labelY + 1);

        // Text
        ctx.fillStyle = '#ffffff';
        ctx.fillText(city.name, screen.x, labelY);

        // Population (smaller)
        if (this.zoom >= 1.2) {
            ctx.font = `${Math.max(8, 10 * this.zoom)}px Arial, sans-serif`;
            const popY = labelY + Math.max(12, 14 * this.zoom);
            ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
            ctx.fillText(city.getPopulationString(), screen.x + 1, popY + 1);
            ctx.fillStyle = '#cccccc';
            ctx.fillText(city.getPopulationString(), screen.x, popY);
        }
    }

    /**
     * Find city at screen coordinates
     */
    getCityAtScreen(screenX, screenY) {
        const worldCoords = this.screenToWorld(screenX, screenY);
        return this.getCityAtWorld(worldCoords.x, worldCoords.y);
    }

    /**
     * Convert screen to world coordinates
     */
    screenToWorld(screenX, screenY) {
        const worldX = this.centerX + (screenX - this.canvas.width / 2) / this.zoom;
        const worldY = this.centerY + (screenY - this.canvas.height / 2) / this.zoom;
        return { x: worldX, y: worldY };
    }

    /**
     * Find city at world coordinates
     */
    getCityAtWorld(worldX, worldY) {
        const clickRadius = 20 / this.zoom;

        for (const city of this.engine.cities) {
            const dist = Math.hypot(city.x - worldX, city.y - worldY);
            if (dist <= clickRadius) {
                return city;
            }
        }

        return null;
    }

    /**
     * Convert hex color to RGB
     */
    hexToRgb(hex) {
        const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        return result ? {
            r: parseInt(result[1], 16),
            g: parseInt(result[2], 16),
            b: parseInt(result[3], 16)
        } : { r: 128, g: 128, b: 128 };
    }

    /**
     * Toggle visibility of layer
     */
    toggleLayer(layer) {
        switch (layer) {
            case 'cities': this.showCities = !this.showCities; break;
            case 'territories': this.showTerritories = !this.showTerritories; break;
            case 'tradeRoutes': this.showTradeRoutes = !this.showTradeRoutes; break;
            case 'labels': this.showLabels = !this.showLabels; break;
        }
    }
}

// Make available globally
window.SimulationRenderer = SimulationRenderer;
