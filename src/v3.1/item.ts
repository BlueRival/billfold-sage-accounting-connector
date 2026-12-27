// Reads products, services and stock items as unified items, and creates, changes and deletes products
// and services. Written from the OpenAPI definitions (read
// 2026-12-27) of Products, Services and Stock Items, under
// https://developer.sage.com/accounting/apis/sagebusinesscloudaccounting/3.1.0/accounting/groups/products-and-services/
// - The id says which one a record is: `product:<id>`, `service:<id>` or `stock:<id>`.
// - An item has one text, its description, which is also its name.
// - An item has several prices, each with a name. The first is the one that Sage lists first. A price
//   that includes tax is not a price before tax, so it is left out.
// - A price names its type, and a new one gets the first type of the company. A change would send all the
//   prices, and the unified item has one, so a price is not changed.
// - A stock item has stock, which the unified item cannot write.

import { Item } from '@billfold/server';
import type { ItemCreate, ItemType, ItemUpdate } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { Meta, Num, Ref, Text, decimalOf, metaOf, present } from './map/common';
import type { Mapped } from './map/common';
import { given } from './map/body';
import type { Body } from './map/body';
import { allOf, each, getOf, namedGet, namedReads } from './reads';
import type { Get, Target } from './reads';
import { changeOne, createOne, deleteOf, refused } from './writes';
import type { Place } from './writes';

// A product has prices, and a service has rates.
const Price = z.object({
  price: Num,
  price_includes_tax: z.boolean().nullish(),
});
const Rate = z.object({
  rate: Num,
  rate_includes_tax: z.boolean().nullish(),
});

const Goods = z.object({
  ...Meta,
  item_code: Text,
  description: z.string(),
  active: z.boolean(),
  sales_ledger_account: Ref,
  sales_tax_rate: Ref,
  sales_prices: z.array(Price).readonly().nullish(),
  sales_rates: z.array(Rate).readonly().nullish(),
  purchase_ledger_account: Ref,
  purchase_tax_rate: Ref,
  purchase_description: Text,
  cost_price: Num,
  quantity_in_stock: Num,
});
type Goods = z.infer<typeof Goods>;

/** The first price before tax. */
function priceOf({
  sales_prices: prices,
  sales_rates: rates,
}: Goods): string | undefined {
  const rate = rates?.[0];
  const first = prices?.[0] ?? {
    price: rate?.rate,
    price_includes_tax: rate?.rate_includes_tax,
  };
  return first.price_includes_tax === true ? undefined : decimalOf(first.price);
}

/** One side of an item, or nothing when it says nothing. */
function sideOf(fields: object): object | undefined {
  const side = present(fields);
  return Object.keys(side).length === 0 ? undefined : side;
}

const itemFrom =
  (name: string, type: ItemType) =>
  (goods: Goods): Mapped<Item> =>
    Item.safeParse(
      present({
        ...metaOf(goods),
        id: `${name}:${goods.id}`,
        status: goods.active ? 'active' : 'archived',
        name: goods.description,
        code: goods.item_code,
        type,
        sales: sideOf({
          unitPrice: priceOf(goods),
          accountId: goods.sales_ledger_account?.id,
          taxRateId: goods.sales_tax_rate?.id,
        }),
        purchase: sideOf({
          unitPrice: decimalOf(goods.cost_price),
          accountId: goods.purchase_ledger_account?.id,
          taxRateId: goods.purchase_tax_rate?.id,
          description: goods.purchase_description,
        }),
        quantityOnHand: decimalOf(goods.quantity_in_stock),
      }),
    ).data;

const KINDS = [
  ['product', 'products', 'non_inventory'],
  ['service', 'services', 'service'],
  ['stock', 'stock_items', 'inventory'],
] as const;

const targetOf = ([name, path, type]: (typeof KINDS)[number]): Target<
  Goods,
  Item
> => ({
  source: { path, type: name, schema: Goods },
  queryOf: ({ includeArchived }) => ({
    active: includeArchived === true ? undefined : 'true',
  }),
  complete: each(itemFrom(name, type)),
});

/** How a new item of one type is written. */
interface Shape {
  readonly name: string;
  readonly root: string;
  /** The path with the types of its prices. */
  readonly priceTypes: string;
  readonly priceTo: (type: string, price: string) => Body;
}

const SHAPES: readonly Shape[] = [
  {
    name: 'product',
    root: 'product',
    priceTypes: 'product_sales_price_types',
    priceTo: (type, price) => ({
      sales_prices: [
        {
          product_sales_price_type_id: type,
          price,
          price_includes_tax: false,
        },
      ],
    }),
  },
  {
    name: 'service',
    root: 'service',
    priceTypes: 'service_rate_types',
    priceTo: (type, rate) => ({
      sales_rates: [
        { service_rate_type_id: type, rate, rate_includes_tax: false },
      ],
    }),
  },
];

interface Written {
  readonly type: ItemType;
  readonly shape: Shape;
  readonly place: Place;
  readonly get: Get<Item>;
}

const WRITTEN: readonly Written[] = KINDS.flatMap(kind => {
  const shape = SHAPES.find(({ name }) => name === kind[0]);
  const target = targetOf(kind);
  const { path, type } = target.source;
  return shape === undefined
    ? []
    : [
        {
          type: kind[2],
          shape,
          place: { path, type, root: shape.root },
          get: getOf(target),
        },
      ];
});

const PriceType = z.object({ id: z.string() });

/** The first price of a new item, or nothing when it has none. */
async function priceFields(
  ctx: CallContext,
  { priceTypes, priceTo }: Shape,
  price?: string,
): Promise<Result<Body>> {
  if (price === undefined) {
    return ok({});
  }
  const types = await allOf(ctx, {
    path: priceTypes,
    type: 'price_type',
    schema: PriceType,
  });
  if (!types.ok) {
    return types;
  }
  const [first] = types.value;
  return first === undefined
    ? refused('sales.unitPrice', 'The company has no types of prices.')
    : ok(priceTo(first.id, price));
}

/** What a create and a change have in common. */
const fieldsTo = ({
  name,
  code,
  sales,
  purchase,
}: ItemUpdate | ItemCreate): Body =>
  given({
    description: name,
    item_code: code,
    sales_ledger_account_id: sales?.accountId,
    sales_tax_rate_id: sales?.taxRateId,
    purchase_ledger_account_id: purchase?.accountId,
    purchase_tax_rate_id: purchase?.taxRateId,
    purchase_description: purchase?.description,
    cost_price: purchase?.unitPrice,
  });

/** Runs a write of the item that an id names. A stock item is only read. */
const written = <T>(run: (one: Written) => Get<T>): Get<T> => {
  const named = namedGet(
    new Map(WRITTEN.map(one => [one.shape.name, run(one)])),
  );
  return async (ctx, id) =>
    id.startsWith('stock:')
      ? refused('id', 'An item with stock is only read.')
      : await named(ctx, id);
};

export const items = {
  ...namedReads(KINDS.map(kind => [kind[0], targetOf(kind)] as const)),
  create: async (ctx, input, options) => {
    const one = WRITTEN.find(({ type }) => type === input.type);
    if (one === undefined) {
      return refused('type', 'An item with stock is only read.');
    }
    const price = await priceFields(ctx, one.shape, input.sales?.unitPrice);
    return price.ok
      ? await createOne(ctx, one.place, {
          body: { ...fieldsTo(input), active: true, ...price.value },
          get: one.get,
          options,
        })
      : price;
  },
  update: async (ctx, id, changes) =>
    await written(({ place, get }) => async (_ctx, own) => {
      const { status } = changes;
      return await changeOne(ctx, place, {
        id: own,
        body: given({
          ...fieldsTo(changes),
          active: status === undefined ? undefined : status === 'active',
        }),
        get,
      });
    })(ctx, id),
  delete: written(({ place }) => deleteOf(place)),
} satisfies HandlerOf<'item'>;
