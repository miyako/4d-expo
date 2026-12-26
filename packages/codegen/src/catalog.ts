export interface NormalizedAttribute {
  name: string;
  rawType: string;
  rawKind?: string;
  primaryKey: boolean;
  readOnly: boolean;
  calculated: boolean;
  relation?: "entity" | "entities";
  relatedDataClass?: string;
  unknownType: boolean;
}

export interface NormalizedDataClass {
  name: string;
  primaryKey?: string;
  attributes: NormalizedAttribute[];
  methods: string[];
  singletons?: NormalizedDataClass[];
}

export interface NormalizedCatalog {
  raw: unknown;
  dataclasses: NormalizedDataClass[];
  singletons: NormalizedDataClass[];
  warnings: string[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function toArrayMap(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.filter(isObject);
  }
  if (isObject(value)) {
    return Object.entries(value).map(([name, entry]) => {
      if (isObject(entry) && typeof entry.name !== "string") {
        return { name, ...entry };
      }
      return entry as Record<string, unknown>;
    });
  }
  return [];
}

function methodNames(methods: unknown): string[] {
  if (Array.isArray(methods)) {
    return methods
      .map((m) => {
        if (typeof m === "string") return m;
        if (isObject(m) && typeof m.name === "string") return m.name;
        return undefined;
      })
      .filter((m): m is string => !!m);
  }
  if (isObject(methods)) return Object.keys(methods);
  return [];
}

function rawTypeOf(attr: Record<string, unknown>): string {
  for (const key of ["type", "fieldType", "sqlType", "kind", "valueType", "dataType"]) {
    const value = attr[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return "";
}

function normalizeAttribute(attr: Record<string, unknown>, dataClass: string): NormalizedAttribute {
  const name = typeof attr.name === "string" ? attr.name : "";
  const rawType = rawTypeOf(attr);
  const lower = rawType.toLowerCase();
  const relatedDataClass =
    typeof attr.relatedDataClass === "string"
      ? attr.relatedDataClass
      : typeof attr.relatedClassName === "string"
        ? attr.relatedClassName
        : undefined;
  const explicitRelation = attr.relationType ?? attr.relation ?? attr.kind;
  let relation: NormalizedAttribute["relation"];
  if (
    /related\s*entit(y|ies)|relation/i.test(rawType) ||
    /related\s*entit(y|ies)/i.test(typeof explicitRelation === "string" ? explicitRelation : "") ||
    relatedDataClass !== undefined
  ) {
    relation = /entit(y|ies)$/.test(lower) && /entities/i.test(lower) ? "entities" : /entities|many/i.test(`${lower} ${String(explicitRelation ?? "")}`) ? "entities" : "entity";
    if (/relatedentities|relatedentities|to many/i.test(`${lower} ${String(explicitRelation ?? "")}`)) relation = "entities";
  }
  const primaryKey = attr.primaryKey === true || attr.primary === true;
  const readOnly = attr.readOnly === true;
  const calculated = attr.calculated === true;
  return {
    name,
    rawType,
    rawKind: typeof attr.kind === "string" ? attr.kind : undefined,
    primaryKey,
    readOnly,
    calculated,
    relation,
    relatedDataClass,
    unknownType: false,
  };
}

function normalizeDataClass(entry: Record<string, unknown>, warnings: string[]): NormalizedDataClass {
  const name = typeof entry.name === "string" ? entry.name : "";
  const attributesRaw =
    entry.attributes ?? entry.__attributes ?? entry.fields ?? entry.properties;
  const attributes = toArrayMap(attributesRaw)
    .map((attr) => normalizeAttribute(attr, name))
    .filter((attr) => attr.name.length > 0);
  for (const attr of attributes) {
    if (!isKnownType(attr)) {
      attr.unknownType = true;
      warnings.push(`Unknown attribute type for ${name}.${attr.name}: "${attr.rawType || "(missing)"}"`);
    }
  }
  const primaryKey =
    typeof entry.primaryKey === "string"
      ? entry.primaryKey
      : attributes.find((a) => a.primaryKey)?.name;
  if (primaryKey && !attributes.some((a) => a.primaryKey || a.name === primaryKey)) {
    warnings.push(`Primary key ${name}.${primaryKey} is not present in attributes`);
  }
  return {
    name,
    primaryKey,
    attributes,
    methods: methodNames(entry.methods ?? entry.functions),
  };
}

export function isKnownType(attr: NormalizedAttribute): boolean {
  if (attr.relation) return true;
  const lower = attr.rawType.toLowerCase();
  if (!lower) return false;
  return /text|string|guid|uuid|bool|integer|longint|long64|int\b|real|number|double|float|date|time|duration|object|collection|array|image|blob|picture/.test(
    lower,
  );
}

/** Extract raw catalog dataclasses without discarding unknown properties. */
export function normalizeCatalog(raw: unknown): NormalizedCatalog {
  const warnings: string[] = [];
  let root: unknown = raw;
  if (isObject(root) && root.catalog !== undefined) root = root.catalog;

  let dataclassSource: unknown;
  let singletonSource: unknown;
  if (Array.isArray(root)) {
    dataclassSource = root;
  } else if (isObject(root)) {
    dataclassSource =
      root.dataclasses ?? root.dataClasses ?? root.__DATACLASSES ?? root.data;
    singletonSource = root.singletons ?? root.$singletons;
    if (dataclassSource && isObject(dataclassSource) && Array.isArray(dataclassSource.dataclasses)) {
      // Some catalogs wrap { dataclasses: { dataclasses: [...] } }.
      dataclassSource = dataclassSource.dataclasses;
    }
  }

  const dataclasses = toArrayMap(dataclassSource)
    .map((entry) => normalizeDataClass(entry, warnings))
    .filter((dc) => dc.name.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
  const singletons = toArrayMap(singletonSource)
    .map((entry) => normalizeDataClass(entry, warnings))
    .filter((dc) => dc.name.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));

  return { raw, dataclasses, singletons, warnings };
}
