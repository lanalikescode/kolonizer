// Resource indices: 0 wood, 1 brick, 2 sheep, 3 wheat, 4 ore
export const RES = ['wood', 'brick', 'sheep', 'wheat', 'ore'];
export const WOOD = 0, BRICK = 1, SHEEP = 2, WHEAT = 3, ORE = 4;
export const DESERT = -1;

export const COST = {
  road: [1, 1, 0, 0, 0],
  settlement: [1, 1, 1, 1, 0],
  city: [0, 0, 0, 2, 3],
  dev: [0, 0, 1, 1, 1],
};

// Development card indices
export const KNIGHT = 0, VP = 1, ROADS = 2, PLENTY = 3, MONOPOLY = 4;
export const DEV = ['knight', 'victory point', 'road building', 'year of plenty', 'monopoly'];
export const DEV_COUNTS = [14, 5, 2, 2, 2];

export const HEX_RESOURCES = [
  WOOD, WOOD, WOOD, WOOD,
  SHEEP, SHEEP, SHEEP, SHEEP,
  WHEAT, WHEAT, WHEAT, WHEAT,
  BRICK, BRICK, BRICK,
  ORE, ORE, ORE,
  DESERT,
];
export const NUMBER_TOKENS = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
// 'any' = 3:1 generic port, otherwise resource index = 2:1
export const PORT_TYPES = ['any', 'any', 'any', 'any', WOOD, BRICK, SHEEP, WHEAT, ORE];

export const BANK_START = 19;
export const PIECES = { roads: 15, settlements: 5, cities: 4 };
export const WIN_VP = 10;

// Ways to roll each total with 2d6
export const PIPS = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1];
export const ROLL_PROB = PIPS.map(p => p / 36);

export const PLAYER_COLORS = ['#d9412b', '#2b6fd9', '#e8e8e8', '#e89b1c'];
export const PLAYER_COLOR_NAMES = ['Red', 'Blue', 'White', 'Orange'];
