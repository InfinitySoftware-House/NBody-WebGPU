/**
 * SimulationEngine.js
 * Main simulation controller - manages time, entities, and world events
 */

class SimulationEngine {
    constructor(worldMap) {
        this.worldMap = worldMap;

        // Time management
        this.year = 0;
        this.month = 1;
        this.ticksPerMonth = 10;
        this.currentTick = 0;
        this.timeScale = 1; // 1x, 2x, 5x, 10x
        this.isRunning = false;
        this.lastUpdateTime = 0;
        this.tickInterval = 100; // Base ms between ticks at 1x speed

        // Entity collections
        this.cities = [];
        this.empires = [];
        this.tradeRoutes = [];

        // World settings
        this.worldWidth = 2000;
        this.worldHeight = 1500;

        // Event listeners
        this.listeners = {
            'tick': [],
            'monthChange': [],
            'yearChange': [],
            'cityFounded': [],
            'empireExpanded': [],
            'tradeRouteCreated': []
        };

        // Resource types
        this.resourceTypes = ['food', 'gold', 'iron', 'wood', 'stone'];
    }

    /**
     * Start the simulation loop
     */
    start() {
        if (this.isRunning) return;
        this.isRunning = true;
        this.lastUpdateTime = performance.now();
        this.simulationLoop();
    }

    /**
     * Pause the simulation
     */
    pause() {
        this.isRunning = false;
    }

    /**
     * Toggle play/pause
     */
    toggle() {
        if (this.isRunning) {
            this.pause();
        } else {
            this.start();
        }
        return this.isRunning;
    }

    /**
     * Set simulation speed
     * @param {number} scale - Time multiplier (1, 2, 5, 10)
     */
    setTimeScale(scale) {
        this.timeScale = Math.max(1, Math.min(100, scale));
    }

    /**
     * Main simulation loop
     */
    simulationLoop() {
        if (!this.isRunning) return;

        const now = performance.now();
        const elapsed = now - this.lastUpdateTime;
        const tickDuration = this.tickInterval / this.timeScale;

        if (elapsed >= tickDuration) {
            this.tick();
            this.lastUpdateTime = now;
        }

        requestAnimationFrame(() => this.simulationLoop());
    }

    /**
     * Process one simulation tick
     */
    tick() {
        this.currentTick++;

        // Advance time
        if (this.currentTick >= this.ticksPerMonth) {
            this.currentTick = 0;
            this.advanceMonth();
        }

        // Update all cities
        for (const city of this.cities) {
            city.update(this);
        }

        // Update all empires
        for (const empire of this.empires) {
            empire.update(this);
        }

        // Process trade routes
        this.processTradeRoutes();

        // Emit tick event
        this.emit('tick', { year: this.year, month: this.month, tick: this.currentTick });
    }

    /**
     * Advance to next month
     */
    advanceMonth() {
        this.month++;
        if (this.month > 12) {
            this.month = 1;
            this.advanceYear();
        }
        this.emit('monthChange', { year: this.year, month: this.month });
    }

    /**
     * Advance to next year
     */
    advanceYear() {
        this.year++;

        // Yearly events
        this.processYearlyEvents();

        this.emit('yearChange', { year: this.year });
    }

    /**
     * Process events that happen once per year
     */
    processYearlyEvents() {
        // City growth and development
        for (const city of this.cities) {
            city.yearlyUpdate(this);
        }

        // Empire expansion attempts
        for (const empire of this.empires) {
            empire.yearlyUpdate(this);
        }

        // Potential new city founding
        this.tryFoundNewCity();

        // Create new trade routes
        this.tryCreateTradeRoute();
    }

    /**
     * Process trade routes (resource transfer)
     */
    processTradeRoutes() {
        for (const route of this.tradeRoutes) {
            if (route.active) {
                route.process(this);
            }
        }
    }

    /**
     * Try to found a new city (with probability)
     */
    tryFoundNewCity() {
        // Only attempt if population pressure exists
        const totalPopulation = this.cities.reduce((sum, c) => sum + c.population, 0);
        const cityCapacity = this.cities.length * 50000;

        if (totalPopulation > cityCapacity * 0.7 && Math.random() < 0.3) {
            const location = this.findSuitableCityLocation();
            if (location) {
                // Find the empire most likely to found here
                const nearestEmpire = this.findNearestEmpire(location.x, location.y);
                if (nearestEmpire) {
                    const city = nearestEmpire.foundCity(location.x, location.y, this);
                    if (city) {
                        this.addCity(city);
                        this.emit('cityFounded', { city, empire: nearestEmpire });
                    }
                }
            }
        }
    }

    /**
     * Try to create a new trade route between cities
     */
    tryCreateTradeRoute() {
        if (this.cities.length < 2) return;

        // Find cities that could benefit from trade
        for (const city of this.cities) {
            if (city.tradeRoutes.length < 3 && Math.random() < 0.2) {
                const partner = this.findTradePartner(city);
                if (partner) {
                    const route = new TradeRoute(city, partner);
                    this.tradeRoutes.push(route);
                    city.tradeRoutes.push(route);
                    partner.tradeRoutes.push(route);
                    this.emit('tradeRouteCreated', { route, cities: [city, partner] });
                }
            }
        }
    }

    /**
     * Find a suitable location for a new city
     * @returns {{x: number, y: number} | null}
     */
    findSuitableCityLocation() {
        const maxAttempts = 50;
        const minCityDistance = 150;

        for (let i = 0; i < maxAttempts; i++) {
            const x = Math.random() * this.worldWidth;
            const y = Math.random() * this.worldHeight;

            // Check if terrain is suitable (not ocean, not mountain)
            const elevation = this.worldMap.getElevation(x, y, this.worldWidth, this.worldHeight);

            // Land only (between beach and mountain)
            if (elevation < 0.42 || elevation > 0.75) continue;

            // Check distance from other cities
            let tooClose = false;
            for (const city of this.cities) {
                const dist = Math.hypot(city.x - x, city.y - y);
                if (dist < minCityDistance) {
                    tooClose = true;
                    break;
                }
            }

            if (!tooClose) {
                return { x, y };
            }
        }

        return null;
    }

    /**
     * Find the nearest empire to a location
     */
    findNearestEmpire(x, y) {
        let nearest = null;
        let minDist = Infinity;

        for (const empire of this.empires) {
            for (const city of empire.cities) {
                const dist = Math.hypot(city.x - x, city.y - y);
                if (dist < minDist) {
                    minDist = dist;
                    nearest = empire;
                }
            }
        }

        return nearest;
    }

    /**
     * Find a trade partner for a city
     */
    findTradePartner(city) {
        const candidates = this.cities.filter(c => {
            if (c === city) return false;
            // Check if route already exists
            for (const route of city.tradeRoutes) {
                if (route.connects(city, c)) return false;
            }
            // Prefer cities with complementary resources
            return true;
        });

        if (candidates.length === 0) return null;

        // Sort by distance (prefer closer cities)
        candidates.sort((a, b) => {
            const distA = Math.hypot(a.x - city.x, a.y - city.y);
            const distB = Math.hypot(b.x - city.x, b.y - city.y);
            return distA - distB;
        });

        // Return closest suitable city
        return candidates[0];
    }

    /**
     * Add a city to the simulation
     */
    addCity(city) {
        this.cities.push(city);
    }

    /**
     * Add an empire to the simulation
     */
    addEmpire(empire) {
        this.empires.push(empire);
    }

    /**
     * Generate the initial world state
     */
    generateInitialWorld() {
        // Generate empires
        const empireCount = 4 + Math.floor(Math.random() * 3); // 4-6 empires
        const empireColors = [
            '#e63946', // Red
            '#457b9d', // Blue
            '#2a9d8f', // Teal
            '#e9c46a', // Gold
            '#9b5de5', // Purple
            '#f4a261', // Orange
            '#06d6a0', // Green
            '#118ab2'  // Cyan
        ];

        const empireNames = [
            'Valdoria', 'Karthage', 'Meridia', 'Norheim',
            'Ashara', 'Vesperia', 'Ironhold', 'Sunspire'
        ];

        for (let i = 0; i < empireCount; i++) {
            const empire = new Empire(
                empireNames[i],
                empireColors[i],
                this
            );
            this.addEmpire(empire);

            // Each empire starts with 1-3 cities
            const startingCities = 1 + Math.floor(Math.random() * 3);
            for (let j = 0; j < startingCities; j++) {
                const location = this.findSuitableCityLocation();
                if (location) {
                    const city = empire.foundCity(location.x, location.y, this);
                    if (city) {
                        this.addCity(city);
                    }
                }
            }
        }

        console.log(`World generated: ${this.empires.length} empires, ${this.cities.length} cities`);
    }

    /**
     * Event system - subscribe to events
     */
    on(event, callback) {
        if (this.listeners[event]) {
            this.listeners[event].push(callback);
        }
    }

    /**
     * Event system - emit events
     */
    emit(event, data) {
        if (this.listeners[event]) {
            for (const callback of this.listeners[event]) {
                callback(data);
            }
        }
    }

    /**
     * Get current date string
     */
    getDateString() {
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
            'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        return `${monthNames[this.month - 1]} Year ${this.year}`;
    }

    /**
     * Get simulation statistics
     */
    getStats() {
        const totalPopulation = this.cities.reduce((sum, c) => sum + c.population, 0);
        return {
            year: this.year,
            month: this.month,
            empireCount: this.empires.length,
            cityCount: this.cities.length,
            totalPopulation,
            tradeRouteCount: this.tradeRoutes.length
        };
    }
}

// Make available globally
window.SimulationEngine = SimulationEngine;
