/**
 * City.js
 * City entity with population, resources, and growth mechanics
 */

class City {
    constructor(name, x, y, empire) {
        this.name = name;
        this.x = x;
        this.y = y;
        this.empire = empire;

        // Population
        this.population = 1000 + Math.floor(Math.random() * 4000);
        this.growthRate = 0.02; // 2% base annual growth

        // Development level
        this.level = 1; // 1=Village, 2=Town, 3=City, 4=Metropolis
        this.levelNames = ['Village', 'Town', 'City', 'Metropolis'];

        // Resources - production and storage
        this.resources = {
            food: { production: 10, stored: 100, capacity: 500 },
            gold: { production: 5, stored: 50, capacity: 500 },
            iron: { production: 0, stored: 0, capacity: 200 },
            wood: { production: 8, stored: 80, capacity: 300 },
            stone: { production: 3, stored: 30, capacity: 200 }
        };

        // Trade connections
        this.tradeRoutes = [];

        // Biome bonuses (set during initialization)
        this.biomeType = null;
        this.biomeBonuses = {};

        // Visual properties
        this.iconSize = this.calculateIconSize();
    }

    /**
     * Initialize city based on its location
     */
    initialize(engine) {
        // Get biome at city location
        const elevation = engine.worldMap.getElevation(this.x, this.y, engine.worldWidth, engine.worldHeight);
        const moisture = engine.worldMap.getMoisture(this.x, this.y, engine.worldWidth, engine.worldHeight, elevation);
        const temperature = engine.worldMap.getTemperature(this.x, this.y, engine.worldWidth, engine.worldHeight, elevation);
        const biome = engine.worldMap.getBiome(elevation, moisture, temperature);

        this.biomeType = biome.name;
        this.applyBiomeBonuses(biome.name);
    }

    /**
     * Apply resource bonuses based on biome
     */
    applyBiomeBonuses(biomeName) {
        // Default modifiers
        const bonuses = {
            food: 1.0,
            gold: 1.0,
            iron: 1.0,
            wood: 1.0,
            stone: 1.0,
            growth: 1.0
        };

        // Biome-specific bonuses
        switch (biomeName) {
            case 'Grassland':
            case 'Dry Grassland':
                bonuses.food = 1.5;
                bonuses.growth = 1.2;
                break;
            case 'Temperate Forest':
            case 'Boreal Forest':
                bonuses.wood = 2.0;
                bonuses.food = 1.2;
                break;
            case 'Tropical Forest':
            case 'Rainforest':
                bonuses.wood = 1.8;
                bonuses.food = 1.3;
                bonuses.gold = 0.8; // Harder to establish trade
                break;
            case 'Mountain':
            case 'Bare Rock':
                bonuses.iron = 2.0;
                bonuses.stone = 2.0;
                bonuses.food = 0.5;
                break;
            case 'Beach':
                bonuses.gold = 1.5; // Trade bonus
                bonuses.food = 1.2; // Fishing
                break;
            case 'Savanna':
                bonuses.food = 1.0;
                bonuses.gold = 1.2;
                break;
            case 'Desert':
            case 'Subtropical Desert':
            case 'Temperate Desert':
                bonuses.food = 0.3;
                bonuses.gold = 1.3; // Trade routes
                bonuses.growth = 0.6;
                break;
            case 'Tundra':
            case 'Taiga':
                bonuses.wood = 1.3;
                bonuses.food = 0.6;
                bonuses.growth = 0.7;
                break;
        }

        this.biomeBonuses = bonuses;

        // Apply bonuses to production
        this.resources.food.production = Math.floor(10 * bonuses.food);
        this.resources.gold.production = Math.floor(5 * bonuses.gold);
        this.resources.wood.production = Math.floor(8 * bonuses.wood);
        this.resources.stone.production = Math.floor(3 * bonuses.stone);
        this.resources.iron.production = Math.floor(2 * bonuses.iron);
        this.growthRate = 0.02 * bonuses.growth;
    }

    /**
     * Per-tick update
     */
    update(engine) {
        // Resource production (scaled by population)
        const productionMultiplier = Math.log10(this.population) / 3;

        for (const [resource, data] of Object.entries(this.resources)) {
            const produced = data.production * productionMultiplier;
            data.stored = Math.min(data.capacity, data.stored + produced / 120); // Divide by ticks per year
        }

        // Consume food
        const foodConsumed = this.population / 10000;
        this.resources.food.stored = Math.max(0, this.resources.food.stored - foodConsumed);
    }

    /**
     * Yearly update - growth and development
     */
    yearlyUpdate(engine) {
        // Population growth based on food availability
        let growthModifier = 1.0;

        if (this.resources.food.stored < 50) {
            // Famine - population decline
            growthModifier = -0.5;
        } else if (this.resources.food.stored < 100) {
            // Low food - reduced growth
            growthModifier = 0.3;
        } else if (this.resources.food.stored > 300) {
            // Abundant food - bonus growth
            growthModifier = 1.5;
        }

        // Apply growth
        const growth = this.population * this.growthRate * growthModifier;
        this.population = Math.max(100, Math.floor(this.population + growth));

        // Migration from trade routes
        for (const route of this.tradeRoutes) {
            const partner = route.getPartner(this);
            if (partner && partner.population > this.population * 1.5) {
                // Migrants from larger cities
                const migrants = Math.floor(partner.population * 0.005);
                this.population += migrants;
            }
        }

        // Check for level up
        this.updateLevel();

        // Update visual size
        this.iconSize = this.calculateIconSize();

        // Upgrade resource capacity with level
        const capacityMultiplier = this.level;
        for (const data of Object.values(this.resources)) {
            data.capacity = Math.floor(data.capacity * capacityMultiplier / this.level);
        }
    }

    /**
     * Update city development level
     */
    updateLevel() {
        if (this.population >= 100000 && this.level < 4) {
            this.level = 4; // Metropolis
        } else if (this.population >= 25000 && this.level < 3) {
            this.level = 3; // City
        } else if (this.population >= 5000 && this.level < 2) {
            this.level = 2; // Town
        }
    }

    /**
     * Calculate icon size based on population
     */
    calculateIconSize() {
        // Size ranges from 4 to 20 based on population
        const minSize = 4;
        const maxSize = 20;
        const logPop = Math.log10(Math.max(100, this.population));
        const normalized = (logPop - 2) / 4; // log10(100)=2, log10(1000000)=6
        return minSize + (maxSize - minSize) * Math.min(1, Math.max(0, normalized));
    }

    /**
     * Get city display name with level
     */
    getDisplayName() {
        return `${this.name} (${this.levelNames[this.level - 1]})`;
    }

    /**
     * Get formatted population string
     */
    getPopulationString() {
        if (this.population >= 1000000) {
            return (this.population / 1000000).toFixed(1) + 'M';
        } else if (this.population >= 1000) {
            return (this.population / 1000).toFixed(1) + 'K';
        }
        return this.population.toString();
    }

    /**
     * Get city info for UI display
     */
    getInfo() {
        return {
            name: this.name,
            level: this.levelNames[this.level - 1],
            population: this.getPopulationString(),
            populationRaw: this.population,
            empire: this.empire ? this.empire.name : 'Independent',
            empireColor: this.empire ? this.empire.color : '#888888',
            biome: this.biomeType,
            resources: {
                food: Math.floor(this.resources.food.stored),
                gold: Math.floor(this.resources.gold.stored),
                iron: Math.floor(this.resources.iron.stored),
                wood: Math.floor(this.resources.wood.stored),
                stone: Math.floor(this.resources.stone.stored)
            }
        };
    }
}

// City name generator
const CityNameGenerator = {
    prefixes: [
        'New', 'Old', 'Fort', 'Port', 'East', 'West', 'North', 'South',
        'Upper', 'Lower', 'Great', 'Little', 'Saint', 'San', 'Mount'
    ],

    roots: [
        'Haven', 'Vale', 'Falls', 'Bridge', 'Ford', 'Creek', 'River',
        'Wood', 'Field', 'Stone', 'Iron', 'Gold', 'Silver', 'Lake',
        'Hill', 'Dale', 'Glen', 'Moor', 'Shire', 'Marsh', 'Hold',
        'Gate', 'Keep', 'Watch', 'Guard', 'Rest', 'Way', 'Cross',
        'Arun', 'Balar', 'Caith', 'Dorn', 'Eryn', 'Fael', 'Gond',
        'Holm', 'Istar', 'Jorn', 'Keld', 'Lorn', 'Mith', 'Norn',
        'Orin', 'Parn', 'Quen', 'Roth', 'Sarn', 'Tarn', 'Uld',
        'Vorn', 'Weld', 'Xan', 'Yorn', 'Zar'
    ],

    suffixes: [
        'ton', 'ville', 'burg', 'berg', 'heim', 'ford', 'mouth',
        'bury', 'worth', 'dale', 'ham', 'wick', 'stead', 'leigh',
        'by', 'thorpe', 'cester', 'pool', 'gate', 'hold'
    ],

    usedNames: new Set(),

    generate() {
        let name = '';
        let attempts = 0;

        while (attempts < 100) {
            const style = Math.floor(Math.random() * 3);

            if (style === 0) {
                // Prefix + Root
                const prefix = this.prefixes[Math.floor(Math.random() * this.prefixes.length)];
                const root = this.roots[Math.floor(Math.random() * this.roots.length)];
                name = prefix + ' ' + root;
            } else if (style === 1) {
                // Root + Suffix
                const root = this.roots[Math.floor(Math.random() * this.roots.length)];
                const suffix = this.suffixes[Math.floor(Math.random() * this.suffixes.length)];
                name = root + suffix;
            } else {
                // Just Root (capitalized)
                name = this.roots[Math.floor(Math.random() * this.roots.length)];
            }

            if (!this.usedNames.has(name)) {
                this.usedNames.add(name);
                return name;
            }

            attempts++;
        }

        // Fallback with number
        name = 'City ' + Math.floor(Math.random() * 1000);
        this.usedNames.add(name);
        return name;
    },

    reset() {
        this.usedNames.clear();
    }
};

// Make available globally
window.City = City;
window.CityNameGenerator = CityNameGenerator;
