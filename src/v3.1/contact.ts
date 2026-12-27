// Reads, creates, changes and deletes the contacts. Written from the OpenAPI definition of Contacts (read 2026-12-27), under
// https://developer.sage.com/accounting/apis/sagebusinesscloudaccounting/3.1.0/accounting/groups/contacts/
// - A contact is a customer or a vendor: "you cannot assign more than one" type, says
//   https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/invoicing.
//   Only a customer has a delivery address.
// - The email address and the phone number belong to the main person, who gets the name of the contact.
// - Its addresses and its main person are records of their own, so their fields are asked for.
// - The main address is the billing address, and the delivery address the shipping address.
// - The manual does not say whether `filter_inactive_contacts` keeps or leaves out what is not active, so
//   it is not used, and the list is filtered here. System contacts take no documents.

import { Contact, CountryCode } from '@billfold/server';
import type { ContactUpdate } from '@billfold/server';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { Meta, Ref, Text, metaOf, present } from './map/common';
import type { Mapped } from './map/common';
import { given, group } from './map/body';
import type { Body } from './map/body';
import { each, getOf, readsOf } from './reads';
import type { Target } from './reads';
import { changeOne, createOne, deleteOf, refused } from './writes';

const Address = z
  .object({
    address_line_1: Text,
    address_line_2: Text,
    city: Text,
    region: Text,
    postal_code: Text,
    country: Ref,
  })
  .nullish();

const Person = z
  .object({ name: Text, telephone: Text, mobile: Text, email: Text })
  .nullish();

const Party = z.object({
  ...Meta,
  name: z.string(),
  reference: Text,
  contact_types: z.array(z.object({ id: z.string() })).readonly(),
  tax_number: Text,
  currency: Ref,
  email: Text,
  is_active: z.boolean().nullish(),
  main_address: Address,
  delivery_address: Address,
  main_contact_person: Person,
});
type Party = z.infer<typeof Party>;

/** The address in a list of its own, or an empty list when no part of it has a value. */
function addressOf(
  kind: 'billing' | 'shipping',
  address: z.infer<typeof Address>,
): readonly object[] {
  if (address === undefined || address === null) {
    return [];
  }
  const filled = present({
    line1: address.address_line_1,
    line2: address.address_line_2,
    city: address.city,
    region: address.region,
    postalCode: address.postal_code,
    countryCode: CountryCode.safeParse(address.country?.id).data,
  });
  return Object.keys(filled).length === 0 ? [] : [{ kind, ...filled }];
}

const firstOf = (...texts: readonly Text[]): Text =>
  texts.find(text => typeof text === 'string' && text.trim() !== '');

function contactFrom(party: Party): Mapped<Contact> {
  const types = party.contact_types.map(({ id }) => id);
  const person = party.main_contact_person;
  return Contact.safeParse(
    present({
      ...metaOf(party),
      status: party.is_active === false ? 'archived' : 'active',
      name: party.name,
      isCustomer: types.includes('CUSTOMER'),
      isVendor: types.includes('VENDOR'),
      email: firstOf(person?.email, party.email),
      phone: firstOf(person?.telephone, person?.mobile),
      taxNumber: party.tax_number,
      currency: party.currency?.id,
      accountNumber: party.reference,
      addresses: [
        ...addressOf('billing', party.main_address),
        ...addressOf('shipping', party.delivery_address),
      ],
    }),
  ).data;
}

export const CONTACTS: Target<Party, Contact> = {
  source: {
    path: 'contacts',
    type: 'contact',
    schema: Party,
    isNested: true,
  },
  queryOf: () => ({ exclude_system: 'true' }),
  isListed: ({ is_active: isActive }, { includeArchived }) =>
    includeArchived === true || isActive !== false,
  complete: each(contactFrom),
};

const PLACE = { ...CONTACTS.source, root: 'contact' };
const get = getOf(CONTACTS);

type Addresses = NonNullable<ContactUpdate['addresses']>;

const EMPTY = { line1: '', line2: '', city: '', region: '', postalCode: '' };

/** The address of one kind, with an empty text for each part that it does not have. */
function addressTo(addresses: Addresses, kind: 'billing' | 'shipping'): Body {
  const found = addresses.find(one => one.kind === kind);
  const { line1, line2, city, region, postalCode } = { ...EMPTY, ...found };
  return given({
    address_line_1: line1,
    address_line_2: line2,
    city,
    region,
    postal_code: postalCode,
    country_id: found?.countryCode ?? '',
  });
}

/** The address of one kind of a new contact, when it has one. */
const newAddress = (
  addresses: Addresses,
  kind: 'billing' | 'shipping',
): Body | undefined =>
  addresses.some(one => one.kind === kind)
    ? {
        address_type_id: kind === 'billing' ? 'ACCOUNTS' : 'DELIVERY',
        ...addressTo(addresses, kind),
      }
    : undefined;

/** The phone number of a change. The mobile number is read when there is no other, so it is cleared too. */
const phoneTo = (phone?: string): Body =>
  given({ telephone: phone, mobile: phone === '' ? '' : undefined });

/** What a create and a change have in common. */
const fieldsTo = (fields: ContactUpdate): Body =>
  given({
    name: fields.name,
    reference: fields.accountNumber,
    tax_number: fields.taxNumber,
    currency_id: fields.currency,
  });

export const contacts = {
  ...readsOf(CONTACTS),
  create: async (ctx, input, options) => {
    const { name, isCustomer, email, phone, addresses } = input;
    const person = group({ telephone: phone, email });
    return await createOne(ctx, PLACE, {
      body: given({
        contact_type_ids: [isCustomer ? 'CUSTOMER' : 'VENDOR'],
        ...fieldsTo(input),
        main_address: newAddress(addresses, 'billing'),
        delivery_address: newAddress(addresses, 'shipping'),
        main_contact_person:
          person === undefined ? undefined : { name, ...person },
      }),
      get,
      options,
    });
  },
  update: async (ctx, id, changes) => {
    const { email, phone, addresses } = changes;
    const now = await get(ctx, id);
    if (!now.ok) {
      return now;
    }
    const isShipped = addresses?.some(({ kind }) => kind === 'shipping');
    if (now.value.isVendor && isShipped === true) {
      return refused('addresses.kind', 'A vendor has a billing address only.');
    }
    return await changeOne(ctx, PLACE, {
      id,
      body: given({
        ...fieldsTo(changes),
        main_address:
          addresses === undefined ? undefined : addressTo(addresses, 'billing'),
        delivery_address:
          addresses === undefined || now.value.isVendor
            ? undefined
            : addressTo(addresses, 'shipping'),
        main_contact_person: group({ ...phoneTo(phone), email }),
      }),
      get,
    });
  },
  delete: deleteOf(PLACE),
} satisfies HandlerOf<'contact'>;
