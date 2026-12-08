/**
 * Idempotent demo data. Two members share one household:
 *   demo@pantrypal.dev / demo1234 (owner)   ·   riya@pantrypal.dev / demo1234 (member)
 * Pantry with expiring + expired lots, 30 days of usage (for run-out prediction), price history, recipes, a list.
 */
import { PrismaClient, Unit } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY);
const ahead = (d: number) => new Date(Date.now() + d * DAY);

let s = 11;
const rnd = () => ((s = (s * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);

// name, unit, category, minQty, barcode, [lots: qty, expiry days from now (null = none), bought days ago], daily use, prices [price per pack, qty, store]
const ITEMS: [string, Unit, string, number, string | null, [number, number | null, number][], number, [number, number, string][]][] = [
  ['Amul Taaza Milk', 'L', 'Dairy', 2, '8901262150064', [[1, 1, 2], [1, 3, 1]], 0.6, [[54, 1, 'BigBasket'], [56, 1, 'Local Dairy'], [58, 1, 'BigBasket']]],
  ['Eggs', 'PIECE', 'Dairy', 6, null, [[12, 9, 4]], 1.5, [[84, 12, 'DMart'], [90, 12, 'Blinkit']]],
  ['Amul Butter', 'G', 'Dairy', 100, '8901262010016', [[500, 40, 10]], 8, [[275, 500, 'DMart'], [285, 500, 'BigBasket']]],
  ['Paneer', 'G', 'Dairy', 200, null, [[200, 2, 3]], 0, [[95, 200, 'Local Dairy'], [100, 200, 'BigBasket']]],
  ['Curd', 'G', 'Dairy', 0, null, [[400, -1, 6]], 0, [[45, 400, 'Local Dairy']]],
  ['Tomato', 'KG', 'Produce', 0.5, null, [[1, 4, 2]], 0.15, [[32, 1, 'Local Market'], [40, 1, 'Blinkit'], [28, 1, 'Local Market']]],
  ['Onion', 'KG', 'Produce', 1, null, [[2, 20, 5]], 0.2, [[38, 1, 'Local Market'], [42, 1, 'DMart']]],
  ['Potato', 'KG', 'Produce', 1, null, [[0.6, 15, 8]], 0.15, [[30, 1, 'Local Market']]],
  ['Coriander', 'PIECE', 'Produce', 0, null, [[1, 1, 2]], 0, [[10, 1, 'Local Market']]],
  ['Banana', 'DOZEN', 'Produce', 0, null, [[1, 2, 3]], 0, [[60, 1, 'Local Market']]],
  ['Bread', 'PACK', 'Bakery', 1, '8901725181222', [[1, 2, 2]], 0.3, [[45, 1, 'Blinkit'], [50, 1, 'Blinkit']]],
  ['Basmati Rice', 'KG', 'Grains & Pulses', 2, '8906001050020', [[1.5, 300, 30]], 0.25, [[649, 5, 'DMart'], [689, 5, 'BigBasket']]],
  ['Toor Dal', 'KG', 'Grains & Pulses', 0.5, null, [[0.8, 200, 25]], 0.08, [[165, 1, 'DMart'], [158, 1, 'DMart']]],
  ['Poha', 'G', 'Grains & Pulses', 250, null, [[500, 120, 15]], 0, [[45, 500, 'DMart']]],
  ['Atta', 'KG', 'Grains & Pulses', 2, '8901725133719', [[4, 90, 12]], 0.3, [[245, 5, 'DMart'], [265, 5, 'BigBasket']]],
  ['Turmeric Powder', 'G', 'Spices', 50, null, [[180, 365, 40]], 0, [[62, 200, 'DMart']]],
  ['Garam Masala', 'G', 'Spices', 30, '8901242110123', [[25, 200, 40]], 0, [[85, 100, 'DMart']]],
  ['Ghee', 'ML', 'Dairy', 200, '8901262030014', [[400, 150, 20]], 10, [[310, 500, 'BigBasket'], [330, 500, 'BigBasket']]],
  ['Parle-G', 'PACK', 'Snacks', 2, '8901719110016', [[1, 60, 7]], 0.2, [[10, 1, 'Local Kirana']]],
  ['Tata Tea Gold', 'G', 'Beverages', 100, '8901052002106', [[250, 200, 14]], 6, [[175, 250, 'DMart'], [190, 250, 'BigBasket']]],
  ['Dishwash Liquid', 'ML', 'Household', 200, null, [[150, null, 20]], 10, [[105, 500, 'DMart']]],
];

const RECIPES = [
  { title: 'Paneer Butter Masala', servings: 2, minutes: 35, tags: ['dinner', 'north-indian'], steps: '1. Sauté onion and tomato in butter until soft.\n2. Blend to a smooth gravy.\n3. Add garam masala, simmer 5 min.\n4. Add paneer cubes and a splash of milk; cook 3 min.\n5. Finish with butter and coriander.',
    ings: [['Paneer', 200, 'G'], ['Tomato', 300, 'G'], ['Onion', 150, 'G'], ['Amul Butter', 30, 'G'], ['Garam Masala', 5, 'G'], ['Amul Taaza Milk', 100, 'ML'], ['Fresh Cream', 50, 'ML']] },
  { title: 'Masala Omelette', servings: 1, minutes: 10, tags: ['breakfast', 'quick'], steps: '1. Whisk eggs with chopped onion, tomato, coriander, salt.\n2. Cook in butter on medium heat, fold and serve with bread.',
    ings: [['Eggs', 2, 'PIECE'], ['Onion', 50, 'G'], ['Tomato', 50, 'G'], ['Amul Butter', 10, 'G'], ['Bread', 1, 'PACK']] },
  { title: 'Kanda Poha', servings: 2, minutes: 15, tags: ['breakfast', 'maharashtrian'], steps: '1. Rinse poha and drain.\n2. Temper mustard seeds, curry leaves, onion and potato.\n3. Add turmeric and poha, mix gently.\n4. Garnish with coriander and lemon.',
    ings: [['Poha', 200, 'G'], ['Onion', 100, 'G'], ['Potato', 150, 'G'], ['Turmeric Powder', 3, 'G'], ['Peanuts', 30, 'G']] },
  { title: 'Dal Tadka', servings: 3, minutes: 30, tags: ['lunch', 'comfort'], steps: '1. Pressure-cook toor dal with turmeric (3 whistles).\n2. Temper ghee, cumin, onion, tomato and garlic.\n3. Pour over dal, simmer 5 min.',
    ings: [['Toor Dal', 200, 'G'], ['Onion', 100, 'G'], ['Tomato', 100, 'G'], ['Ghee', 2, 'TBSP'], ['Turmeric Powder', 3, 'G']] },
  { title: 'Veg Pulao', servings: 3, minutes: 30, tags: ['lunch', 'one-pot'], steps: '1. Soak rice 20 min.\n2. Sauté whole spices, onion and mixed veg in ghee.\n3. Add rice and water (1:2), cook covered until done.',
    ings: [['Basmati Rice', 300, 'G'], ['Onion', 100, 'G'], ['Mixed Vegetables', 250, 'G'], ['Ghee', 2, 'TBSP'], ['Garam Masala', 5, 'G']] },
] as const;

const CAT_OF: Record<string, string> = { 'Fresh Cream': 'Dairy', Peanuts: 'Snacks', 'Mixed Vegetables': 'Frozen' };

async function main() {
  if (await prisma.user.findUnique({ where: { email: 'demo@pantrypal.dev' } })) {
    console.log('[seed] demo data already present');
    return;
  }
  const pw = await bcrypt.hash('demo1234', 10);
  const owner = await prisma.user.create({ data: { email: 'demo@pantrypal.dev', name: 'Aarav Sharma', password: pw } });
  const member = await prisma.user.create({ data: { email: 'riya@pantrypal.dev', name: 'Riya Sharma', password: pw } });
  const hh = await prisma.household.create({
    data: {
      name: 'Sharma Family', inviteCode: 'SHARMA26',
      members: { create: [{ userId: owner.id, role: 'OWNER' }, { userId: member.id, role: 'MEMBER' }] },
      lists: { create: { title: 'Main List' } },
    },
    include: { lists: true },
  });

  const idOf = new Map<string, string>();
  for (const [name, unit, category, minQty, barcode, lots, daily, prices] of ITEMS) {
    const item = await prisma.item.create({
      data: { householdId: hh.id, name, defaultUnit: unit, category, preferredAisle: category, minQty, barcode, preferredStore: prices[0]?.[2] },
    });
    idOf.set(name, item.id);
    for (const [qty, exp, bought] of lots) {
      await prisma.inventoryLot.create({ data: { itemId: item.id, qty, unit, boughtAt: ago(bought), expiryAt: exp === null ? null : exp < 0 ? ago(-exp) : ahead(exp) } });
    }
    // price history spread over ~3 months, oldest first so the newest is the latest record
    for (const [i, [price, qty, store]] of [...prices].reverse().entries()) {
      await prisma.priceHistory.create({ data: { itemId: item.id, price, qty, unit, store, recordedAt: ago(90 - i * 30 - Math.floor(rnd() * 10)) } });
    }
    // 30 days of consumption so the predictor has a usage rate
    if (daily > 0) {
      const events = [];
      for (let d = 30; d >= 1; d--) {
        if (rnd() < 0.75) events.push({ itemId: item.id, qty: Math.round(daily * (0.7 + rnd() * 0.8) * 100) / 100, kind: 'consume', userId: rnd() < 0.5 ? owner.id : member.id, at: ago(d) });
      }
      await prisma.usageEvent.createMany({ data: events });
    }
  }
  // a little waste this month for the dashboard
  const curd = idOf.get('Curd')!;
  await prisma.usageEvent.create({ data: { itemId: curd, qty: 200, kind: 'discard', userId: member.id, at: ago(2) } });

  for (const r of RECIPES) {
    const ingredients = [];
    for (const [name, qty, unit] of r.ings) {
      let itemId = idOf.get(name);
      if (!itemId) {
        const it = await prisma.item.create({ data: { householdId: hh.id, name, defaultUnit: unit as Unit, category: CAT_OF[name] ?? 'Other', preferredAisle: CAT_OF[name] ?? 'Other' } });
        idOf.set(name, it.id);
        itemId = it.id;
      }
      ingredients.push({ name, qty, unit: unit as Unit, itemId });
    }
    await prisma.recipe.create({ data: { householdId: hh.id, title: r.title, servings: r.servings, minutes: r.minutes, tags: [...r.tags], stepsMd: r.steps, ingredients: { create: ingredients } } });
  }

  const listId = hh.lists[0].id;
  await prisma.groceryEntry.createMany({
    data: [
      { listId, itemId: idOf.get('Fresh Cream'), qty: 200, unit: 'ML', source: 'recipe', note: 'for Paneer Butter Masala' },
      { listId, itemId: idOf.get('Potato'), qty: 1, unit: 'KG', source: 'lowstock' },
      { listId, customText: 'Birthday candles', source: 'manual' },
      { listId, itemId: idOf.get('Banana'), qty: 1, unit: 'DOZEN', source: 'manual', checked: true, checkedBy: member.id },
    ],
  });
  console.log(`[seed] Sharma Family: ${ITEMS.length} pantry items, ${RECIPES.length} recipes. Logins: demo@pantrypal.dev / riya@pantrypal.dev (demo1234), invite code SHARMA26`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
