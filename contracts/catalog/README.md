# Catalog contract

The raw `$catalog` / `$catalog/$all` response is the source of truth. Fixtures under
`fixtures/catalog/` wrap that object with capture metadata and preserve it verbatim
inside `catalog`; the SDK never rewrites the raw object in place.

`@4d/codegen` normalizes the raw object into data classes, attributes, methods and
relations. The normalization is tolerant of the metadata shape differences between
4D releases:

- data classes may be `dataclasses`, `dataClasses`, or an array at the root;
- attributes may be an array or an object keyed by attribute name;
- type information is read from `type`, `fieldType`, `sqlType`, `kind`, `valueType`
  or `dataType`;
- unknown type names are preserved in the catalog fixture and mapped to `unknown`
  (or `any`) in generated TypeScript with a warning.

The canonical fixture schema lives in
`contracts/json-schema/catalog-fixture.schema.json`.
