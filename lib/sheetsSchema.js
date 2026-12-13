// Column layout of the Google Sheet that replaces the Airtable base.
// Each Airtable table is one tab, each Airtable field is one column. The
// rest of the app keeps using the Airtable field ids it always has; this
// file is the only place that knows which column each id lives in.
//
// Every tab starts with three bookkeeping columns:
//   Record ID  - permanent id for the row (what the app calls recordId)
//   Modified   - when anything in the row last changed (ISO time, UTC)
//   Deleted    - TRUE once the row is deleted; rows are never removed or
//                moved, so a row's position never changes between saves.
//
// Column types: 'text' (default), 'bool', 'number', 'links' (a list of
// Record IDs from another tab, stored comma-separated).

const META_COLUMNS = ['Record ID', 'Modified', 'Deleted'];

const TABLES = {
  tbl5YWY1ZJkyQFqwA: {
    tab: 'Items',
    fields: [
      ['fldrkj40W6BEqo7t7', 'ID'],
      ['fldSrDyNtDKCl7rQ6', 'Section'],
      ['fldu3EHzANg7Z3IXp', 'Order', 'number'],
      ['fldALdjmUxHFSSzFG', 'Type'],
      ['fld25jJR1AMopuNxi', 'Text'],
      ['fldrN4aVSspePy7vr', 'Meta'],
      ['fldKTM8Fk3wTp9MzM', 'Link'],
      ['fld9pB5zVo9CKRu2U', 'Checked', 'bool'],
      ['fldEN9LbQAqLlvefi', 'Urgent', 'bool'],
      ['fldKgBZtCvn17zSTz', 'UpdatedAt'],
      ['fldHGGCCQXAh26RIi', 'AI Reviewed', 'bool'],
      ['fld4eBYLc1sDmKSle', 'Carried Over', 'bool'],
      ['fldgxEjh2wJv3rHl8', 'Reopened', 'bool'],
      ['fldGaoxSvdPZ24Qz7', 'Archived', 'bool'],
      ['fldd9vzVV1UQbiK2M', 'Reminder Date'],
      ['fldqd9cvJprGG0KcJ', 'Recurring', 'bool'],
      ['fld1s3r607w9e5uPQ', 'Recurring Interval'],
      ['fldRHIJyQ838r4mQe', 'Recurring Custom Days', 'number'],
      ['fldgzbFZ5Nn0toJ0c', 'Recurring Last Reset'],
      ['fldpkMsjUOgXwD9GN', 'Auto Archive', 'bool'],
      ['fldWjl489txo5Veil', 'Delegated To', 'links'],
      ['fldS9GAjRcn2XTX7N', 'Delegated At'],
      ['fldcXTKTo9u0j1Itj', 'Delegate Invite Sent', 'bool'],
      ['fldAF0H87YnQb1HWw', 'Delegate Last Nudge'],
      ['fldTaLzVRCtKCNPuR', 'Nudge Mode'],
      ['fldcOLa3aiygxvhn2', 'Nudge Interval'],
      ['fldZAViZgLRSaoF3Z', 'Nudge Custom Days', 'number'],
      ['fld05IISJfNF0XGxI', 'Delegate Mode'],
      ['fldJlfvCR8Fn1b8pG', 'Delegate Completed By', 'links'],
    ],
    // Airtable "lookup" field: the names of the contacts in Delegated To.
    // Not stored; worked out from the Contacts tab whenever an item is read.
    lookups: [{ id: 'fldd2qTkHZSrTGK3H', from: 'fldWjl489txo5Veil', table: 'tblL5jNEElKF3jJ1V', field: 'fldcyNKQBb2dTxzBI' }],
  },
  tblmmZ3d2aXGxz9Xw: {
    tab: 'Heartbeat Findings',
    fields: [
      ['fldGtoqozYPr3bhoL', 'Finding ID'],
      ['fldvUGVp7u4pMrBCy', 'Source'],
      ['fld7W7fD2mlM9CO3I', 'Summary'],
      ['fldjvkxgXdiOOCTkH', 'Detail'],
      ['fldtlhhgTksnM9Enj', 'Suggested Section'],
      ['fldVvf0yUXUm2bNMM', 'Suggested Urgent', 'bool'],
      ['fldtOHB8lPRkjDd63', 'Found At'],
      ['fldveU25wcLKRy0vu', 'Calendar Synced', 'bool'],
      ['fldcOPaK27QFjwKjK', 'Processed', 'bool'],
    ],
  },
  tblN363yqJug43X4L: {
    tab: 'Daily Snapshots',
    fields: [
      ['fldi9CANHYbZ5ZEUl', 'Snapshot Key'],
      ['fldhuwUMZjx9vWozu', 'Date'],
      ['fldRdHk7ssC8ROSFB', 'Item Id'],
      ['fld3yTsT2lBpvBGXc', 'Section'],
      ['fldbwotJbDS2TmxM7', 'Text'],
      ['fldi6PxgJukcbdCcL', 'Meta'],
      ['fld92sGadqMxayOui', 'Checked', 'bool'],
      ['fldWcnLHUYsC51hdZ', 'Urgent', 'bool'],
    ],
  },
  tblL5jNEElKF3jJ1V: {
    tab: 'Contacts',
    fields: [
      ['fldcyNKQBb2dTxzBI', 'Name'],
      ['fldFGwezsssQW9cV2', 'Email'],
      ['fldGHEqvk7cleuNU9', 'Phone'],
      ['fldnPKzxpgBVJN1Gm', 'Token'],
    ],
  },
};

// Expand each table into lookup maps used by the store.
Object.values(TABLES).forEach((t) => {
  t.headers = META_COLUMNS.concat(t.fields.map((f) => f[1]));
  t.byId = {};
  t.fields.forEach(([id, name, type]) => { t.byId[id] = { id, name, type: type || 'text' }; });
});

module.exports = { TABLES, META_COLUMNS };
