// Seed for the dynamic catalog (docs/multi-business-architecture.md): the 3 main categories, today's 4 shop types and
// their menu groups. Generated from the app's own lists (Slipzo/src/lib/productGroups.js and the locale files) so
// existing shops see exactly what they see today. After the migration the admin manages all of this.

export const VAGUE_CATEGORIES = [
  "general",
  "others",
  "other",
  "small business / cafe & tea",
  "kirana / grocery shop",
  "hotel or food restaurant",
  "cloth & garments shop",
  "clothing & garments shop"
]

export const SEED_CATEGORIES = [
  {
    "code": "token_based",
    "name": "Token-Based",
    "icon": "🎟️",
    "sort_order": 0,
    "description": "Tea shops, cafes, juice and snack centres: quick orders and tokens",
    "name_i18n": {
      "hi": "टोकन आधारित",
      "mr": "टोकन आधारित"
    },
    "default_has_inventory": false,
    "default_has_tables": false,
    "default_has_khata": true,
    "default_has_token": true
  },
  {
    "code": "inventory",
    "name": "Inventory",
    "icon": "📦",
    "sort_order": 1,
    "description": "Kirana, grocery and clothing shops that keep stock",
    "name_i18n": {
      "hi": "इन्वेंटरी",
      "mr": "इन्व्हेंटरी"
    },
    "default_has_inventory": true,
    "default_has_tables": false,
    "default_has_khata": false,
    "default_has_token": false
  },
  {
    "code": "pos",
    "name": "POS",
    "icon": "🧾",
    "sort_order": 2,
    "description": "Hotels and restaurants: tables and counter billing",
    "name_i18n": {
      "hi": "पीओएस",
      "mr": "पीओएस"
    },
    "default_has_inventory": false,
    "default_has_tables": true,
    "default_has_khata": false,
    "default_has_token": false
  }
]

export const SEED_SHOP_TYPES = [
  {
    "code": "small_business",
    "category": "token_based",
    "name": "Cafe, Tea & Snacks",
    "icon": "☕",
    "sort_order": 0,
    "description": "Chai tapri, coffee shop, bakery, snacks, juices & quick bites",
    "name_i18n": {
      "hi": "छोटा व्यवसाय / कैफ़े और चाय",
      "mr": "लहान व्यवसाय / कॅफे आणि चहा"
    },
    "description_i18n": {
      "hi": "चाय टपरी, कॉफ़ी शॉप, बेकरी, स्नैक्स, जूस और त्वरित नाश्ता",
      "mr": "चहा टपरी, कॉफी शॉप, बेकरी, स्नॅक्स, ज्यूस आणि फास्ट फूड"
    },
    "legacy_table": "small_business",
    "has_inventory": false,
    "has_tables": false,
    "has_khata": true,
    "has_token": true
  },
  {
    "code": "kirana_grocery",
    "category": "inventory",
    "name": "Kirana / Grocery",
    "icon": "🛒",
    "sort_order": 1,
    "description": "Daily grocery, atta, rice, pulses, spices, packaged food & FMCG",
    "name_i18n": {
      "hi": "किराना / ग्रोसरी दुकान",
      "mr": "किराणा / ग्रोसरी दुकान"
    },
    "description_i18n": {
      "hi": "दैनिक किराना, आटा, चावल, दालें, मसाले, पैकेज्ड खाद्य और एफएमसीजी",
      "mr": "दैनिक किराणा, पीठ, तांदूळ, डाळी, मसाले, पॅकबंद अन्न आणि एफएमसीजी"
    },
    "legacy_table": "kirana_store",
    "has_inventory": true,
    "has_tables": false,
    "has_khata": false,
    "has_token": false
  },
  {
    "code": "clothing_garments",
    "category": "inventory",
    "name": "Cloth & Garments",
    "icon": "👗",
    "sort_order": 2,
    "description": "Apparel, shirts, jeans, sarees, kids wear & readymade garments",
    "name_i18n": {
      "hi": "कपड़े और गारमेंट्स दुकान",
      "mr": "कापड आणि गारमेंट्स दुकान"
    },
    "description_i18n": {
      "hi": "कपड़े, शर्ट, जींस, साड़ियां, बच्चों के कपड़े और रेडीमेड गारमेंट्स",
      "mr": "कपडे, शर्ट, जीन्स, साड्या, लहान मुलांचे कपडे आणि रेडीमेड गारमेंट्स"
    },
    "legacy_table": "clothing_garments",
    "has_inventory": true,
    "has_tables": false,
    "has_khata": false,
    "has_token": false
  },
  {
    "code": "hotel_food",
    "category": "pos",
    "name": "Hotel / Restaurant",
    "icon": "🍽️",
    "sort_order": 3,
    "description": "Dine-in restaurant, thalis, Chinese, starters & hotel meals",
    "name_i18n": {
      "hi": "होटल या फ़ूड रेस्टोरेंट",
      "mr": "हॉटेल किंवा फूड रेस्टॉरंट"
    },
    "description_i18n": {
      "hi": "डाइन-इन रेस्टोरेंट, थाली, चायनीज, स्टार्टर्स और भोजन",
      "mr": "डाइन-इन रेस्टॉरंट, थाळी, चायनीज, स्टार्टर्स आणि हॉटेल जेवण"
    },
    "legacy_table": "hotel_food",
    "has_inventory": false,
    "has_tables": true,
    "has_khata": false,
    "has_token": false
  }
]

// per shop type code
export const SEED_PRODUCT_GROUPS = {
  "small_business": [
    {
      "code": "street",
      "name": "Street Food & Chaat",
      "icon": "🌯",
      "keywords": [
        "street",
        "chaat",
        "pav",
        "pani puri",
        "panipuri",
        "golgappa",
        "bhel",
        "sev puri",
        "dahi puri",
        "dabeli",
        "roll",
        "frankie",
        "momo",
        "momos"
      ],
      "match_order": 0,
      "sort_order": 2,
      "is_fallback": false,
      "name_i18n": {
        "hi": "स्ट्रीट फ़ूड और चाट",
        "mr": "स्ट्रीट फूड आणि चाट"
      }
    },
    {
      "code": "tea",
      "name": "Tea & Coffee",
      "icon": "☕",
      "keywords": [
        "tea",
        "chai",
        "tapri",
        "coffee",
        "cafe",
        "latte",
        "cappuccino",
        "espresso",
        "milk",
        "lassi",
        "juice",
        "shake",
        "cold drink",
        "drink"
      ],
      "match_order": 1,
      "sort_order": 0,
      "is_fallback": false,
      "name_i18n": {
        "hi": "चाय और कॉफ़ी",
        "mr": "चहा आणि कॉफी"
      }
    },
    {
      "code": "snacks",
      "name": "Snacks & Bakery",
      "icon": "🥐",
      "keywords": [
        "snack",
        "pakora",
        "pakoda",
        "bhaji",
        "bhajji",
        "samosa",
        "kachori",
        "sabudana",
        "brownie",
        "cake",
        "pastry",
        "puff",
        "cookie",
        "pizza",
        "burger",
        "sandwich",
        "fries",
        "toast"
      ],
      "match_order": 2,
      "sort_order": 3,
      "is_fallback": false,
      "name_i18n": {
        "hi": "स्नैक्स और बेकरी",
        "mr": "स्नॅक्स आणि बेकरी"
      }
    },
    {
      "code": "south",
      "name": "South Indian",
      "icon": "🫓",
      "keywords": [
        "south",
        "tiffin",
        "dosa",
        "idli",
        "vada",
        "uttapam",
        "utappa",
        "uthappam",
        "upma",
        "sambar",
        "appam",
        "pongal"
      ],
      "match_order": 3,
      "sort_order": 1,
      "is_fallback": false,
      "name_i18n": {
        "hi": "साउथ इंडियन",
        "mr": "साउथ इंडियन"
      }
    },
    {
      "code": "others",
      "name": "Others",
      "icon": "🛍️",
      "keywords": [],
      "match_order": 4,
      "sort_order": 4,
      "is_fallback": true,
      "name_i18n": {
        "hi": "अन्य",
        "mr": "इतर"
      }
    }
  ],
  "kirana_grocery": [
    {
      "code": "staples",
      "name": "Atta, Rice & Dal",
      "icon": "🌾",
      "keywords": [
        "atta",
        "flour",
        "maida",
        "besan",
        "suji",
        "sooji",
        "rava",
        "rice",
        "basmati",
        "dal",
        "pulse",
        "rajma",
        "chana",
        "moong",
        "poha"
      ],
      "match_order": 0,
      "sort_order": 0,
      "is_fallback": false,
      "name_i18n": {
        "hi": "आटा, चावल और दाल",
        "mr": "आटा, तांदूळ आणि डाळ"
      }
    },
    {
      "code": "health",
      "name": "Health & Wellness",
      "icon": "🌿",
      "keywords": [
        "health",
        "wellness",
        "honey",
        "supplement",
        "tablet",
        "tablets",
        "capsule",
        "chyawanprash",
        "green tea",
        "immunity",
        "protein"
      ],
      "match_order": 1,
      "sort_order": 5,
      "is_fallback": false,
      "name_i18n": {
        "hi": "सेहत और वेलनेस",
        "mr": "आरोग्य आणि वेलनेस"
      }
    },
    {
      "code": "personal",
      "name": "Personal Care",
      "icon": "🧴",
      "keywords": [
        "personal",
        "soap",
        "shampoo",
        "conditioner",
        "face wash",
        "facewash",
        "body wash",
        "bodywash",
        "hand wash",
        "handwash",
        "lotion",
        "face cream",
        "fairness cream",
        "cold cream",
        "body cream",
        "serum",
        "face pack",
        "gel",
        "toothpaste",
        "toothbrush",
        "colgate",
        "hair oil",
        "skin",
        "beauty",
        "cosmetic",
        "deo",
        "talc",
        "talcum"
      ],
      "match_order": 2,
      "sort_order": 4,
      "is_fallback": false,
      "name_i18n": {
        "hi": "पर्सनल केयर",
        "mr": "पर्सनल केअर"
      }
    },
    {
      "code": "oil",
      "name": "Oil, Salt & Sugar",
      "icon": "🫒",
      "keywords": [
        "oil",
        "ghee",
        "salt",
        "sugar",
        "jaggery",
        "gur",
        "vanaspati"
      ],
      "match_order": 3,
      "sort_order": 1,
      "is_fallback": false,
      "name_i18n": {
        "hi": "तेल, नमक और चीनी",
        "mr": "तेल, मीठ आणि साखर"
      }
    },
    {
      "code": "snacks",
      "name": "Snacks & Drinks",
      "icon": "🍪",
      "keywords": [
        "biscuit",
        "cookie",
        "snack",
        "namkeen",
        "chips",
        "noodle",
        "maggi",
        "pasta",
        "tea",
        "coffee",
        "drink",
        "beverage",
        "juice",
        "chocolate",
        "rusk",
        "bhujia",
        "wafer"
      ],
      "match_order": 4,
      "sort_order": 3,
      "is_fallback": false,
      "name_i18n": {
        "hi": "स्नैक्स और पेय",
        "mr": "स्नॅक्स आणि पेये"
      }
    },
    {
      "code": "spices",
      "name": "Spices & Masala",
      "icon": "🌶️",
      "keywords": [
        "spice",
        "masala",
        "mirch",
        "chilli",
        "chili",
        "haldi",
        "turmeric",
        "jeera",
        "cumin",
        "dhaniya",
        "coriander",
        "pepper",
        "hing",
        "garam"
      ],
      "match_order": 5,
      "sort_order": 2,
      "is_fallback": false,
      "name_i18n": {
        "hi": "मसाले",
        "mr": "मसाले"
      }
    },
    {
      "code": "home",
      "name": "Home & Cleaning",
      "icon": "🧹",
      "keywords": [
        "detergent",
        "dishwash",
        "dish wash",
        "vim",
        "cleaner",
        "cleaning",
        "household",
        "floor",
        "toilet",
        "phenyl",
        "surf",
        "agarbatti"
      ],
      "match_order": 6,
      "sort_order": 6,
      "is_fallback": true,
      "name_i18n": {
        "hi": "घर और सफ़ाई",
        "mr": "घर आणि स्वच्छता"
      }
    }
  ],
  "clothing_garments": [
    {
      "code": "kids",
      "name": "Kids Wear",
      "icon": "🧸",
      "keywords": [
        "kid",
        "kids",
        "boy",
        "boys",
        "girl",
        "girls",
        "baby",
        "child",
        "children",
        "infant",
        "frock",
        "toddler"
      ],
      "match_order": 0,
      "sort_order": 2,
      "is_fallback": false,
      "name_i18n": {
        "hi": "बच्चों के कपड़े",
        "mr": "मुलांचे कपडे"
      }
    },
    {
      "code": "winter",
      "name": "Winter & Jackets",
      "icon": "🧥",
      "keywords": [
        "jacket",
        "winter",
        "winterwear",
        "sweater",
        "hoodie",
        "sweatshirt",
        "coat",
        "blazer",
        "shawl",
        "thermal",
        "pullover"
      ],
      "match_order": 1,
      "sort_order": 3,
      "is_fallback": false,
      "name_i18n": {
        "hi": "सर्दी और जैकेट",
        "mr": "हिवाळी आणि जॅकेट"
      }
    },
    {
      "code": "essentials",
      "name": "Essentials & More",
      "icon": "🧦",
      "keywords": [
        "essential",
        "active",
        "sock",
        "socks",
        "vest",
        "banyan",
        "boxer",
        "brief",
        "innerwear",
        "track",
        "jogger",
        "sport",
        "gym",
        "lounge"
      ],
      "match_order": 2,
      "sort_order": 4,
      "is_fallback": false,
      "name_i18n": {
        "hi": "ज़रूरी और अन्य",
        "mr": "आवश्यक आणि इतर"
      }
    },
    {
      "code": "women",
      "name": "Women's Wear",
      "icon": "👗",
      "keywords": [
        "women",
        "womens",
        "ladies",
        "lady",
        "saree",
        "sari",
        "kurti",
        "lehenga",
        "dupatta",
        "salwar",
        "anarkali",
        "blouse",
        "leggings"
      ],
      "match_order": 3,
      "sort_order": 1,
      "is_fallback": false,
      "name_i18n": {
        "hi": "महिलाओं के कपड़े",
        "mr": "महिलांचे कपडे"
      }
    },
    {
      "code": "men",
      "name": "Men's Wear",
      "icon": "👔",
      "keywords": [
        "men",
        "mens",
        "gents",
        "shirt",
        "trouser",
        "jeans",
        "chino",
        "polo",
        "kurta",
        "dhoti"
      ],
      "match_order": 4,
      "sort_order": 0,
      "is_fallback": true,
      "name_i18n": {
        "hi": "पुरुषों के कपड़े",
        "mr": "पुरुषांचे कपडे"
      }
    }
  ],
  "hotel_food": [
    {
      "code": "desserts",
      "name": "Desserts & Drinks",
      "icon": "🍨",
      "keywords": [
        "dessert",
        "sweet",
        "drink",
        "juice",
        "lassi",
        "tea",
        "chai",
        "coffee",
        "ice cream",
        "kulfi",
        "gulab",
        "halwa",
        "shake",
        "beverage",
        "mocktail",
        "soda"
      ],
      "match_order": 0,
      "sort_order": 4,
      "is_fallback": false,
      "name_i18n": {
        "hi": "मिठाई और पेय",
        "mr": "गोड पदार्थ आणि पेये"
      }
    },
    {
      "code": "breads",
      "name": "Breads & Rice",
      "icon": "🫓",
      "keywords": [
        "bread",
        "tandoor",
        "roti",
        "naan",
        "paratha",
        "kulcha",
        "rice",
        "biryani",
        "pulao",
        "jeera rice",
        "fried rice"
      ],
      "match_order": 1,
      "sort_order": 2,
      "is_fallback": false,
      "name_i18n": {
        "hi": "रोटी और चावल",
        "mr": "पोळी आणि भात"
      }
    },
    {
      "code": "starters",
      "name": "Starters",
      "icon": "🍢",
      "keywords": [
        "starter",
        "appetizer",
        "tikka",
        "kebab",
        "kabab",
        "soup",
        "manchurian",
        "lollipop",
        "65",
        "chilli",
        "crispy",
        "spring roll"
      ],
      "match_order": 2,
      "sort_order": 0,
      "is_fallback": false,
      "name_i18n": {
        "hi": "स्टार्टर्स",
        "mr": "स्टार्टर्स"
      }
    },
    {
      "code": "breakfast",
      "name": "Breakfast & Snacks",
      "icon": "🍳",
      "keywords": [
        "breakfast",
        "omlette",
        "omelette",
        "egg",
        "poha",
        "upma",
        "sandwich",
        "toast",
        "snack",
        "maggi",
        "idli",
        "dosa",
        "pav bhaji"
      ],
      "match_order": 3,
      "sort_order": 3,
      "is_fallback": false,
      "name_i18n": {
        "hi": "नाश्ता और स्नैक्स",
        "mr": "नाश्ता आणि स्नॅक्स"
      }
    },
    {
      "code": "main",
      "name": "Main Course & Thalis",
      "icon": "🍛",
      "keywords": [
        "main",
        "course",
        "curry",
        "thali",
        "meal",
        "paneer",
        "dal",
        "sabzi",
        "gravy",
        "kofta",
        "korma",
        "chicken",
        "mutton"
      ],
      "match_order": 4,
      "sort_order": 1,
      "is_fallback": true,
      "name_i18n": {
        "hi": "मेन कोर्स और थाली",
        "mr": "मेन कोर्स आणि थाळी"
      }
    }
  ]
}
