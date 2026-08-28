export interface NicheCategory {
  id: string;
  name: string;
  subNiches: string[];
}

export const CATEGORIZED_NICHES: NicheCategory[] = [
  {
    id: 'all',
    name: 'All',
    subNiches: [],
  },
  {
    id: 'gaming',
    name: 'Gaming & eSports',
    subNiches: [
      "Let's Plays",
      'Speedrunning',
      'Game Walkthroughs',
      'Mobile Gaming',
      'VR Gaming',
      'Retro Gaming',
      'eSports & Competitive',
    ],
  },
  {
    id: 'tech',
    name: 'Tech & Gadgets',
    subNiches: [
      'Smartphone Reviews',
      'Smart Home Devices',
      'PC Builds & Hardware',
      'AI Tool Tutorials',
      'Wearable Tech',
      'Coding & Dev',
    ],
  },
  {
    id: 'finance',
    name: 'Personal Finance & Investing',
    subNiches: [
      'Stock Market Trading',
      'Crypto & Web3',
      'Real Estate Investing',
      'Budgeting & Debt-Free',
      'Passive Income & FIRE',
      'Credit Card & Travel Hacking',
      'Side-Hustle Case Studies',
      'Small Business Finance',
    ],
  },
  {
    id: 'travel',
    name: 'Travel & Vlogs',
    subNiches: [
      'Budget Travel',
      'Luxury Travel',
      'Adventure & Nomadic',
      'Sustainable Travel',
      'AI-Assisted Travel Guides',
      'Van Life & Road Trips',
      'Local City Guides',
    ],
  },
  {
    id: 'fitness',
    name: 'Health & Fitness',
    subNiches: [
      'Home Workouts & Calisthenics',
      'Yoga & Pilates',
      'Gym & CrossFit',
      'Endurance & Cardio',
      'Weight Loss & Nutrition',
      'Mental Health & Mindfulness',
      'Bodybuilding',
    ],
  },
  {
    id: 'food',
    name: 'Food & Cooking',
    subNiches: [
      'Recipe Tutorials',
      'Baking & Pastry',
      'Restaurant Reviews',
      'ASMR Eating (Mukbang)',
      'Budget Meals & Meal Prep',
    ],
  },
  {
    id: 'business',
    name: 'Business & Marketing',
    subNiches: [
      'Digital Marketing',
      'Entrepreneurship & Startups',
      'E-Commerce & Dropshipping',
      'Startup Pitch Breakdown',
      'Productivity & Workflow',
    ],
  },
  {
    id: 'education',
    name: 'Education & Science',
    subNiches: [
      'History Documentaries',
      'Math & Physics Tutorials',
      'Language Learning & Podcasts',
      'Space & Astronomy',
      'Trivia & Deep Research',
    ],
  },
  {
    id: 'faceless',
    name: 'Faceless & Ambient',
    subNiches: [
      'Sleep & Ambient Soundscapes',
      'Narrative Storytelling',
      'Book Summaries & Literary',
      'Legal & Court Drama Analysis',
      'Senior Health & Longevity',
      'Deeply Researched Top-10s',
      'Historical Mini-Documentaries',
    ],
  },
  {
    id: 'beauty',
    name: 'Beauty & Fashion',
    subNiches: [
      'Makeup Tutorials',
      'Skincare Routines',
      'Clothing Hauls & Lookbooks',
      'Styling Tips & Wardrobe',
    ],
  },
  {
    id: 'entertainment',
    name: 'Entertainment & Comedy',
    subNiches: [
      'Comedy Skits',
      'Stand-Up Comedy',
      'Movie & TV Reviews',
      'Celebrity News & Gossip',
      'Reaction Videos',
    ],
  },
  {
    id: 'lifestyle',
    name: 'Lifestyle & Vlogs',
    subNiches: [
      'Daily Vlogs',
      'Family & Parenting Vlogs',
      'Study With Me',
      'Home Organization & Minimalism',
    ],
  },
  {
    id: 'pets',
    name: 'Pets & Animals',
    subNiches: [
      'Pet Training & Care',
      'Wildlife Facts & Documentaries',
      'Animal Rescue Stories',
      'Bird Watching & Nature',
    ],
  },
  {
    id: 'diy',
    name: 'DIY & Crafts',
    subNiches: [
      'Woodworking',
      'Home Repair & Renovation',
      'Sewing & Fashion Crafts',
      'Painting & Fine Art',
      'Miniatures & Modeling',
    ],
  },
];

export const ALL_NICHE_NAMES = CATEGORIZED_NICHES.map((c) => c.name);

export function getSubNichesForNiche(nicheName: string): string[] {
  if (!nicheName || nicheName === 'All') {
    // Return a curated blend of popular sub-niches
    return CATEGORIZED_NICHES.flatMap((c) => c.subNiches).slice(0, 16);
  }
  const found = CATEGORIZED_NICHES.find(
    (c) => c.name.toLowerCase() === nicheName.toLowerCase() || nicheName.toLowerCase().includes(c.id)
  );
  if (found && found.subNiches.length > 0) {
    return found.subNiches;
  }
  return CATEGORIZED_NICHES.flatMap((c) => c.subNiches).slice(0, 12);
}
