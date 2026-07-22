const TAG_TO_TYPE = {
  24: 2,   // Pothole -> Infrastructure
  90: 2,   // Road Crack
  92: 2,   // Sinkhole
  44: 2,   // Drainage
  15: 2,   // Canal
  96: 2,   // Broken Utility Pole
  97: 14,  // Traffic Sign
  39: 14,  // Traffic Light
  104: 14, // Traffic Congestion
  57: 14,  // Illegal Parking
  30: 14,  // Loading Zone
  20: 1,   // Waste Collection
  98: 1,   // Garbage
  84: 1,   // Water Pollution
  91: 1,   // Pollution
  36: 4,   // Fire
  88: 4,   // Electrical Fire
  83: 4,   // Gas Leak
  16: 4,   // Rescue
  71: 4,   // Trapped Person
  49: 7,   // Stray Dog
  95: 7,   // Animal Bite
  6: 7,    // Dangerous Animal
  75: 7,   // Livestock
  9: 3,    // Drugs
  55: 3,   // Robbery
  89: 3,   // Weapons
  18: 3,   // Illegal Gambling
  22: 13,  // Illegal Construction
  69: 13,  // Building Permit
  8: 13,   // Structural Damage
};

module.exports = { TAG_TO_TYPE };