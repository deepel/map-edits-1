export type GeometryKind = 'Point' | 'LineString' | 'Polygon' | 'MultiPolygon';

export type LngLat = [number, number]; // [lon, lat] canonical
export type WorldPt = [number, number]; // projected planar for viewport

export interface EditorEntity {
  id: string;
  layerId: string;
  kind: GeometryKind;
  // Canonical geometry in WGS84 lon/lat. Polygon uses outer ring only (array of rings[0] points).
  coordinates: number[] | number[][] | number[][][] | number[][][][];
  properties: Record<string, unknown>;
  sourceId?: string;
  sourceFile?: string;
  sourceCrs?: string;
  dxfPolyline?: { type: 'POLYLINE' | 'LWPOLYLINE'; vertices: Array<{ x: number; y: number; bulge: number }>; closed: boolean; sourceCrs: string; valid: boolean };
  hidden?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Layer {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  frozen: boolean;
  selectable: boolean;
  locked: boolean;
  kind?: GeometryKind | 'Mixed';
  sourceFile?: string;
  parentId?: string | null;
  collapsed?: boolean;
  fieldDefs?: FieldDef[];
}

export interface FieldDef {
  key: string;
  label: string;
  type: 'text' | 'number' | 'boolean';
  required?: boolean;
  system?: boolean;
}

export interface ProjectMeta {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  description?: string;
  projectCrs: string; // display/working CRS, e.g. EPSG:32638
}

export interface EditorProject {
  meta: ProjectMeta;
  layers: Layer[];
  entities: EditorEntity[];
  activeLayerId: string | null;
  settings: {
    gridVisible: boolean;
    axesVisible: boolean;
    snapVertex: boolean;
    snapEndpoint: boolean;
    snapEdge: boolean;
    snapIntersection: boolean;
    ortho: boolean;
  };
}

export interface HistoryEntry {
  label: string;
  at: string;
  snapshot: string; // JSON of project data
}

export interface CommandState {
  name: string;
  phase: string;
  points: WorldPt[]; // world points collected
  cursorWorld?: WorldPt;
  tempKind?: GeometryKind;
}


