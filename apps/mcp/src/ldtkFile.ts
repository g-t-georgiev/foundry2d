/** The parts of an LDtk project (`.ldtk`, https://ldtk.io/json) this server works with. */

export interface Field {
  __identifier: string;
  __type: string;
  __value: unknown;
  __tile: null;
  defUid: number;
  realEditorValues: unknown[];
}

export interface Entity {
  __identifier: string;
  __grid: number[];
  __pivot: number[];
  __tags: string[];
  __tile: unknown;
  __smartColor: string;
  __worldX?: number;
  __worldY?: number;
  iid: string;
  width: number;
  height: number;
  defUid: number;
  px: number[];
  fieldInstances: Field[];
}

export interface Layer {
  __identifier: string;
  __type: string;
  __cWid: number;
  __cHei: number;
  __gridSize: number;
  __pxTotalOffsetX: number;
  __pxTotalOffsetY: number;
  iid: string;
  levelId: number;
  layerDefUid: number;
  intGridCsv: number[];
  autoLayerTiles: unknown[];
  entityInstances: Entity[];
}

export interface Level {
  identifier: string;
  iid: string;
  uid: number;
  worldX: number;
  worldY: number;
  pxWid: number;
  pxHei: number;
  __bgColor: string;
  useAutoIdentifier: boolean;
  fieldInstances: Field[];
  layerInstances: Layer[] | null;
  __neighbours: { levelIid: string }[];
}

export interface FieldDef {
  identifier: string;
  uid: number;
  __type: string;
  canBeNull: boolean;
  arrayMinLength: number | null;
  arrayMaxLength: number | null;
  min: number | null;
  max: number | null;
  defaultOverride: { params?: unknown[] } | null;
  symmetricalRef: boolean;
}

export interface EntityDef {
  identifier: string;
  uid: number;
  tags: string[];
  width: number;
  height: number;
  pivotX: number;
  pivotY: number;
  resizableX: boolean;
  resizableY: boolean;
  allowOutOfBounds: boolean;
  maxCount: number;
  limitScope: string;
  color: string;
  tileRect: unknown;
  fieldDefs: FieldDef[];
}

export interface LayerDef {
  identifier: string;
  uid: number;
  type: string;
  gridSize: number;
  intGridValues: { value: number; identifier: string | null; color: string }[];
  requiredTags: string[];
  excludedTags: string[];
}

export interface EnumDef {
  identifier: string;
  values: { id: string }[];
}

export interface World {
  iid: string;
  worldLayout: string | null;
  worldGridWidth: number | null;
  levels: Level[];
}

export interface Project extends World {
  worlds: World[];
  nextUid: number;
  dummyWorldIid: string;
  externalLevels: boolean;
  defs: {
    layers: LayerDef[];
    entities: EntityDef[];
    enums: EnumDef[];
    externalEnums: EnumDef[];
    levelFields: FieldDef[];
  };
}
