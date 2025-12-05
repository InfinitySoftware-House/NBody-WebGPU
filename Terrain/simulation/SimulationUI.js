/**
 * SimulationUI.js
 * Control panel for simulation - time controls, stats, and info panels
 */

class SimulationUI {
    constructor(engine, renderer) {
        this.engine = engine;
        this.renderer = renderer;

        // Selected entity for info panel
        this.selectedCity = null;
        this.selectedEmpire = null;

        // Callback for going to a city (set by main script)
        this.onGoToCity = null;

        // Create UI elements
        this.createUI();

        // Update interval
        this.updateInterval = null;
    }

    /**
     * Go to a city's location on the map
     */
    goToCity(city) {
        if (!city) return;
        if (this.onGoToCity) {
            this.onGoToCity(city.x, city.y);
        }
    }

    /**
     * Create all UI elements
     */
    createUI() {
        // Main container
        this.container = document.createElement('div');
        this.container.id = 'simulation-ui';
        this.container.innerHTML = `
            <div class="sim-panel sim-controls">
                <div class="sim-header">
                    <span class="sim-title">World Simulation</span>
                    <span class="sim-date" id="sim-date">Year 0</span>
                </div>
                <div class="sim-time-controls">
                    <button id="sim-play-btn" class="sim-btn" title="Play/Pause">
                        <span class="play-icon">▶</span>
                    </button>
                    <div class="sim-speed-control">
                        <label>Speed:</label>
                        <input type="range" id="sim-speed" min="1" max="100" value="1" step="1">
                        <span id="sim-speed-label">1x</span>
                    </div>
                </div>
                <div class="sim-stats" id="sim-stats">
                    <div class="stat-row">
                        <span class="stat-label">Empires:</span>
                        <span class="stat-value" id="stat-empires">0</span>
                    </div>
                    <div class="stat-row">
                        <span class="stat-label">Cities:</span>
                        <span class="stat-value" id="stat-cities">0</span>
                    </div>
                    <div class="stat-row">
                        <span class="stat-label">Population:</span>
                        <span class="stat-value" id="stat-population">0</span>
                    </div>
                    <div class="stat-row">
                        <span class="stat-label">Trade Routes:</span>
                        <span class="stat-value" id="stat-routes">0</span>
                    </div>
                </div>
                <div class="sim-layers">
                    <label class="layer-toggle">
                        <input type="checkbox" id="layer-territories" checked> Territories
                    </label>
                    <label class="layer-toggle">
                        <input type="checkbox" id="layer-routes" checked> Trade Routes
                    </label>
                    <label class="layer-toggle">
                        <input type="checkbox" id="layer-labels" checked> Labels
                    </label>
                </div>
            </div>
            
            <div class="sim-panel sim-info-panel" id="sim-info-panel" style="display: none;">
                <div class="info-header">
                    <span class="info-title" id="info-title">City Info</span>
                    <button class="close-btn" id="close-info">×</button>
                </div>
                <div class="info-content" id="info-content"></div>
            </div>
            
            <div class="sim-panel sim-empire-list" id="sim-empire-list">
                <div class="sim-header">
                    <span class="sim-title">Empires</span>
                </div>
                <div class="empire-list-content" id="empire-list-content"></div>
            </div>
        `;

        document.body.appendChild(this.container);

        // Set up event listeners
        this.setupEventListeners();
    }

    /**
     * Set up UI event listeners
     */
    setupEventListeners() {
        // Play/Pause button
        const playBtn = document.getElementById('sim-play-btn');
        playBtn.addEventListener('click', () => {
            const isRunning = this.engine.toggle();
            playBtn.querySelector('.play-icon').textContent = isRunning ? '⏸' : '▶';
            playBtn.classList.toggle('playing', isRunning);
        });

        // Speed slider
        const speedSlider = document.getElementById('sim-speed');
        const speedLabel = document.getElementById('sim-speed-label');
        speedSlider.addEventListener('input', (e) => {
            const speed = parseInt(e.target.value);
            this.engine.setTimeScale(speed);
            speedLabel.textContent = speed + 'x';
        });

        // Layer toggles
        document.getElementById('layer-territories').addEventListener('change', (e) => {
            this.renderer.toggleLayer('territories');
        });
        document.getElementById('layer-routes').addEventListener('change', (e) => {
            this.renderer.toggleLayer('tradeRoutes');
        });
        document.getElementById('layer-labels').addEventListener('change', (e) => {
            this.renderer.toggleLayer('labels');
        });

        // Close info panel
        document.getElementById('close-info').addEventListener('click', () => {
            this.hideInfoPanel();
        });

        // Subscribe to simulation events
        this.engine.on('tick', () => this.updateStats());
        this.engine.on('yearChange', () => this.updateDate());
        this.engine.on('cityFounded', (data) => this.onCityFounded(data));
    }

    /**
     * Start UI update loop
     */
    start() {
        this.updateDate();
        this.updateStats();
        this.updateEmpireList();

        // Update empire list periodically
        this.updateInterval = setInterval(() => {
            this.updateEmpireList();
        }, 2000);
    }

    /**
     * Update date display
     */
    updateDate() {
        document.getElementById('sim-date').textContent = this.engine.getDateString();
    }

    /**
     * Update statistics display
     */
    updateStats() {
        const stats = this.engine.getStats();
        document.getElementById('stat-empires').textContent = stats.empireCount;
        document.getElementById('stat-cities').textContent = stats.cityCount;
        document.getElementById('stat-population').textContent = this.formatPopulation(stats.totalPopulation);
        document.getElementById('stat-routes').textContent = stats.tradeRouteCount;
    }

    /**
     * Update empire list
     */
    updateEmpireList() {
        const container = document.getElementById('empire-list-content');
        container.innerHTML = '';

        // Sort empires by population
        const sortedEmpires = [...this.engine.empires].sort((a, b) =>
            b.totalPopulation - a.totalPopulation
        );

        for (const empire of sortedEmpires) {
            const info = empire.getInfo();
            const item = document.createElement('div');
            item.className = 'empire-item';
            item.innerHTML = `
                <div class="empire-color" style="background-color: ${info.color}"></div>
                <div class="empire-details">
                    <div class="empire-name">${info.name}</div>
                    <div class="empire-stats">${info.cityCount} cities • ${info.population}</div>
                </div>
            `;
            item.addEventListener('click', () => this.showEmpireInfo(empire));
            container.appendChild(item);
        }
    }

    /**
     * Show city info panel
     */
    showCityInfo(city) {
        if (!city) return;

        this.selectedCity = city;
        const info = city.getInfo();

        const panel = document.getElementById('sim-info-panel');
        const title = document.getElementById('info-title');
        const content = document.getElementById('info-content');

        title.textContent = info.name;
        content.innerHTML = `
            <div class="info-row">
                <span class="info-label">Type:</span>
                <span class="info-value">${info.level}</span>
            </div>
            <div class="info-row">
                <span class="info-label">Population:</span>
                <span class="info-value">${info.population}</span>
            </div>
            <div class="info-row">
                <span class="info-label">Empire:</span>
                <span class="info-value">
                    <span class="empire-color-dot" style="background-color: ${info.empireColor}"></span>
                    ${info.empire}
                </span>
            </div>
            <div class="info-row">
                <span class="info-label">Biome:</span>
                <span class="info-value">${info.biome || 'Unknown'}</span>
            </div>
            <div class="info-section">
                <span class="info-section-title">Resources</span>
                <div class="resource-grid">
                    <div class="resource-item">🌾 ${info.resources.food}</div>
                    <div class="resource-item">💰 ${info.resources.gold}</div>
                    <div class="resource-item">⛏️ ${info.resources.iron}</div>
                    <div class="resource-item">🪵 ${info.resources.wood}</div>
                    <div class="resource-item">🪨 ${info.resources.stone}</div>
                </div>
            </div>
        `;

        panel.style.display = 'block';
    }

    /**
     * Show empire info panel
     */
    showEmpireInfo(empire) {
        if (!empire) return;

        this.selectedEmpire = empire;
        const info = empire.getInfo();

        const panel = document.getElementById('sim-info-panel');
        const title = document.getElementById('info-title');
        const content = document.getElementById('info-content');

        title.innerHTML = `<span class="empire-color-dot" style="background-color: ${info.color}"></span> ${info.name}`;
        content.innerHTML = `
            <div class="info-row">
                <span class="info-label">Capital:</span>
                <span class="info-value">${info.capital}</span>
            </div>
            <div class="info-row">
                <span class="info-label">Cities:</span>
                <span class="info-value">${info.cityCount}</span>
            </div>
            <div class="info-row">
                <span class="info-label">Population:</span>
                <span class="info-value">${info.population}</span>
            </div>
            <div class="info-row">
                <span class="info-label">Technology:</span>
                <span class="info-value">${info.techLevel}</span>
            </div>
            <div class="info-row">
                <span class="info-label">Culture:</span>
                <span class="info-value">${info.cultureLevel}</span>
            </div>
            <div class="info-section">
                <span class="info-section-title">Cities (click to locate)</span>
                <div class="city-list">
                    ${empire.cities.map(c => `
                        <div class="city-list-item" data-city="${c.name}">
                            <span>${c.name} (${c.getPopulationString()})</span>
                            <span class="goto-icon">📍</span>
                        </div>
                    `).join('')}
                </div>
            </div>
        `;

        // Add click handlers for cities - teleport to city location
        content.querySelectorAll('.city-list-item').forEach(item => {
            item.addEventListener('click', () => {
                const cityName = item.dataset.city;
                const city = empire.cities.find(c => c.name === cityName);
                if (city) {
                    this.goToCity(city);
                    this.showCityInfo(city);
                }
            });
        });

        panel.style.display = 'block';
    }

    /**
     * Hide info panel
     */
    hideInfoPanel() {
        document.getElementById('sim-info-panel').style.display = 'none';
        this.selectedCity = null;
        this.selectedEmpire = null;
    }

    /**
     * Handle city founded event
     */
    onCityFounded(data) {
        // Could show notification
        console.log(`New city founded: ${data.city.name} by ${data.empire.name}`);
    }

    /**
     * Format population number
     */
    formatPopulation(pop) {
        if (pop >= 1000000) {
            return (pop / 1000000).toFixed(1) + 'M';
        } else if (pop >= 1000) {
            return (pop / 1000).toFixed(1) + 'K';
        }
        return pop.toString();
    }

    /**
     * Cleanup
     */
    destroy() {
        if (this.updateInterval) {
            clearInterval(this.updateInterval);
        }
        if (this.container && this.container.parentNode) {
            this.container.parentNode.removeChild(this.container);
        }
    }
}

// Make available globally
window.SimulationUI = SimulationUI;
