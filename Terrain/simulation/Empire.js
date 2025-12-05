/**
 * Empire.js
 * Empire/faction system with territory and relations
 */

class Empire {
    constructor(name, color, engine) {
        this.name = name;
        this.color = color;
        this.engine = engine;

        // Cities under control
        this.cities = [];

        // Capital city (first city or largest)
        this.capital = null;

        // Territory (calculated from cities)
        this.territory = [];
        this.territoryDirty = true;

        // Empire stats
        this.totalPopulation = 0;
        this.totalResources = {
            food: 0,
            gold: 0,
            iron: 0,
            wood: 0,
            stone: 0
        };

        // Culture and tech level (affects growth and expansion)
        this.cultureLevel = 1 + Math.random() * 0.5;
        this.techLevel = 1 + Math.random() * 0.5;

        // Expansion tendency
        this.expansionRate = 0.1 + Math.random() * 0.2;

        // Alpha for territory overlay
        this.territoryAlpha = 0.25;
    }

    /**
     * Found a new city for this empire
     */
    foundCity(x, y, engine) {
        const name = CityNameGenerator.generate();
        const city = new City(name, x, y, this);
        city.initialize(engine);

        this.cities.push(city);
        this.territoryDirty = true;

        // First city becomes capital
        if (!this.capital) {
            this.capital = city;
            city.population = Math.floor(city.population * 1.5); // Capital bonus
        }

        return city;
    }

    /**
     * Per-tick update
     */
    update(engine) {
        // Recalculate totals
        this.totalPopulation = 0;
        for (const key of Object.keys(this.totalResources)) {
            this.totalResources[key] = 0;
        }

        for (const city of this.cities) {
            this.totalPopulation += city.population;
            for (const [resource, data] of Object.entries(city.resources)) {
                this.totalResources[resource] += data.stored;
            }
        }
    }

    /**
     * Yearly update - expansion and development
     */
    yearlyUpdate(engine) {
        // Update capital (largest city becomes capital)
        if (this.cities.length > 0) {
            this.capital = this.cities.reduce((max, city) =>
                city.population > max.population ? city : max, this.cities[0]);
        }

        // Tech and culture growth
        this.techLevel += 0.01 * Math.random();
        this.cultureLevel += 0.01 * Math.random();

        // Mark territory for recalculation
        this.territoryDirty = true;
    }

    /**
     * Calculate territory polygons (Voronoi-style)
     * Returns array of points defining territory boundaries
     */
    calculateTerritory(engine) {
        if (!this.territoryDirty && this.territory.length > 0) {
            return this.territory;
        }

        this.territory = [];

        if (this.cities.length === 0) return this.territory;

        // For each city, calculate its area of influence
        const influenceRadius = 80; // Base radius

        for (const city of this.cities) {
            // Radius based on population
            const radius = influenceRadius * (0.5 + city.level * 0.5) * Math.sqrt(city.population / 1000);

            this.territory.push({
                x: city.x,
                y: city.y,
                radius: Math.min(radius, 200), // Cap at 200
                city: city
            });
        }

        this.territoryDirty = false;
        return this.territory;
    }

    /**
     * Check if a point is within empire territory
     */
    containsPoint(x, y) {
        for (const area of this.territory) {
            const dist = Math.hypot(x - area.x, y - area.y);
            if (dist <= area.radius) {
                return true;
            }
        }
        return false;
    }

    /**
     * Get empire info for UI
     */
    getInfo() {
        return {
            name: this.name,
            color: this.color,
            cityCount: this.cities.length,
            capital: this.capital ? this.capital.name : 'None',
            population: this.formatPopulation(this.totalPopulation),
            populationRaw: this.totalPopulation,
            techLevel: this.techLevel.toFixed(2),
            cultureLevel: this.cultureLevel.toFixed(2)
        };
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
}

/**
 * TradeRoute.js
 * Trade route between two cities
 */

class TradeRoute {
    constructor(cityA, cityB) {
        this.cityA = cityA;
        this.cityB = cityB;
        this.active = true;

        // Calculate distance
        this.distance = Math.hypot(cityA.x - cityB.x, cityA.y - cityB.y);

        // Trade efficiency (inverse of distance)
        this.efficiency = Math.max(0.1, 1 - this.distance / 500);

        // Resources traded
        this.tradeVolume = 5 * this.efficiency;

        // Age of route
        this.age = 0;
    }

    /**
     * Check if route connects two specific cities
     */
    connects(city1, city2) {
        return (this.cityA === city1 && this.cityB === city2) ||
            (this.cityA === city2 && this.cityB === city1);
    }

    /**
     * Get the partner city
     */
    getPartner(city) {
        if (city === this.cityA) return this.cityB;
        if (city === this.cityB) return this.cityA;
        return null;
    }

    /**
     * Process trade (called each tick)
     */
    process(engine) {
        if (!this.active) return;

        // Trade gold for resources
        // City with more gold buys from city with more resources
        const resources = ['food', 'wood', 'iron', 'stone'];

        for (const resource of resources) {
            const aHas = this.cityA.resources[resource].stored;
            const bHas = this.cityB.resources[resource].stored;
            const aGold = this.cityA.resources.gold.stored;
            const bGold = this.cityB.resources.gold.stored;

            // Trade imbalance
            if (aHas > bHas * 1.5 && bGold > 10) {
                // A sells to B
                const amount = Math.min(this.tradeVolume, aHas * 0.1, bGold * 0.5);
                this.cityA.resources[resource].stored -= amount;
                this.cityB.resources[resource].stored += amount;
                this.cityA.resources.gold.stored += amount * 0.5;
                this.cityB.resources.gold.stored -= amount * 0.5;
            } else if (bHas > aHas * 1.5 && aGold > 10) {
                // B sells to A
                const amount = Math.min(this.tradeVolume, bHas * 0.1, aGold * 0.5);
                this.cityB.resources[resource].stored -= amount;
                this.cityA.resources[resource].stored += amount;
                this.cityB.resources.gold.stored += amount * 0.5;
                this.cityA.resources.gold.stored -= amount * 0.5;
            }
        }

        this.age++;

        // Efficiency increases with age
        this.efficiency = Math.min(1, this.efficiency + 0.0001);
        this.tradeVolume = 5 * this.efficiency;
    }

    /**
     * Get route path for rendering
     */
    getPath() {
        return {
            x1: this.cityA.x,
            y1: this.cityA.y,
            x2: this.cityB.x,
            y2: this.cityB.y,
            active: this.active,
            efficiency: this.efficiency
        };
    }
}

// Make available globally
window.Empire = Empire;
window.TradeRoute = TradeRoute;
