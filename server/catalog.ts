import type { Product } from "../shared/types.js";

const rows: Array<[string, string, string, string, string, number, Product["art"], string, string[]]> = [
  ["milk-amul", "Toned Milk", "Amul Taaza", "Dairy", "1 litre", 58, "milk", "#cbdce7", ["milk", "doodh", "दूध", "toned"]],
  ["milk-mother", "Toned Milk", "Mother Dairy", "Dairy", "1 litre", 60, "milk", "#d1e1c2", ["milk", "doodh", "दूध"]],
  ["bread-wheat", "Whole Wheat Bread", "Harvest Gold", "Bakery", "400 g", 50, "bread", "#d6b78b", ["bread", "ब्रेड", "brown", "whole wheat"]],
  ["bread-white", "Classic White Bread", "Britannia", "Bakery", "400 g", 40, "bread", "#e5cda9", ["bread", "ब्रेड", "white"]],
  ["banana", "Fresh Bananas", "Farm fresh", "Produce", "6 pieces", 45, "fruit", "#e6cf65", ["banana", "bananas", "kela", "kele", "केले"]],
  ["apple", "Royal Gala Apples", "Farm fresh", "Produce", "4 pieces", 120, "fruit", "#d68876", ["apple", "apples", "seb", "सेब"]],
  ["rice", "Everyday Basmati Rice", "India Gate", "Pantry", "1 kg", 110, "bag", "#d9bfcf", ["rice", "chawal", "चावल"]],
  ["atta", "Whole Wheat Atta", "Aashirvaad", "Pantry", "1 kg", 65, "bag", "#dfb7a4", ["atta", "flour", "आटा"]],
  ["dal", "Toor Dal", "Tata Sampann", "Pantry", "1 kg", 155, "bag", "#e0ca83", ["dal", "lentils", "दाल"]],
  ["sugar", "Pure Sugar", "Madhur", "Pantry", "1 kg", 52, "bag", "#cbdae5", ["sugar", "cheeni", "chini", "चीनी"]],
  ["salt", "Iodised Salt", "Tata", "Pantry", "1 kg", 28, "bag", "#c9d9ce", ["salt", "namak", "नमक"]],
  ["tea", "Premium Tea", "Tata Tea", "Pantry", "250 g", 145, "box", "#c3d3a3", ["tea", "chai", "चाय"]],
  ["coffee", "Classic Coffee", "Nescafé", "Pantry", "50 g", 180, "bottle", "#bc9d82", ["coffee", "कॉफी"]],
  ["oil", "Sunflower Oil", "Fortune", "Pantry", "1 litre", 140, "bottle", "#e6cf83", ["oil", "tel", "तेल"]],
  ["curd", "Fresh Curd", "Amul", "Dairy", "400 g", 40, "box", "#bbd3e1", ["curd", "yogurt", "dahi", "दही"]],
  ["paneer", "Fresh Paneer", "Mother Dairy", "Dairy", "200 g", 95, "box", "#bed5bd", ["paneer", "पनीर"]],
  ["butter", "Salted Butter", "Amul", "Dairy", "100 g", 60, "box", "#e4d49a", ["butter", "makhan", "मक्खन"]],
  ["potato", "Fresh Potatoes", "Farm fresh", "Produce", "1 kg", 35, "bag", "#cbb090", ["potato", "potatoes", "aloo", "आलू"]],
  ["onion", "Red Onions", "Farm fresh", "Produce", "1 kg", 40, "bag", "#d4a9bf", ["onion", "onions", "pyaaz", "pyaz", "प्याज"]],
  ["tomato", "Fresh Tomatoes", "Farm fresh", "Produce", "500 g", 30, "fruit", "#d18f7c", ["tomato", "tomatoes", "tamatar", "टमाटर"]],
  ["soap", "Gentle Bath Soap", "Dove", "Household", "100 g", 65, "box", "#d8dfd2", ["soap", "sabun", "साबुन"]],
  ["detergent", "Laundry Detergent", "Surf Excel", "Household", "500 g", 120, "bag", "#a9c8de", ["detergent", "washing", "wash clothes", "सर्फ"]],
  ["dishwash", "Dishwashing Liquid", "Vim", "Household", "500 ml", 105, "bottle", "#c0d485", ["dishwash", "dishes", "bartan", "बर्तन"]],
  ["biscuits", "Marie Gold Biscuits", "Britannia", "Pantry", "250 g", 45, "box", "#dbb778", ["biscuits", "biscuit", "बिस्कुट"]],
];
export const catalog: Product[] = rows.map(([id, name, brand, category, pack, price, art, color, aliases]) => ({
  id, name, brand, category, pack, price, art, color, aliases, stock: 20,
}));
export const byId = (id: string) => catalog.find(p => p.id === id);
export function search(query: string): Product[] {
  const q = query.toLowerCase().trim();
  const stop = new Set(["add", "order", "me", "my", "usual", "please", "one", "two", "three", "four", "five", "some", "the", "a", "an", "of", "pack", "packs", "litre", "litres", "liter", "liters", "kg", "to", "for", "change", "make", "get", "do", "ek", "kar", "karo"]);
  const words = q.split(/\s+/).filter(w => w.length > 1 && !stop.has(w) && !/^\d/.test(w));
  return catalog.map(p => {
    const text = `${p.name} ${p.brand} ${p.category} ${p.aliases.join(" ")}`.toLowerCase();
    const score = words.reduce((n, w) => n + (text.includes(w) ? 1 : 0), 0);
    return { p, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).map(x => x.p);
}
