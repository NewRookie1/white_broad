export type Point = { x: number; y: number };

export type BBox = { minX: number; minY: number; maxX: number; maxY: number };

export type Stroke = {
  id: string;
  userId: string;
  tool: 'pen' | 'eraser';
  color: string;
  width: number;
  points: Point[];
  bbox: BBox | null;
};

export type User = {
  id: string;
  name: string;
  color: string;
  admin: boolean;
};

export type Msg =
  | { type: 'join'; user: { name: string; color: string }; adminToken?: string }
  | { type: 'init'; userId: string; isAdmin: boolean; strokes: Stroke[]; users: User[] }
  | { type: 'user:join'; user: User }
  | { type: 'user:leave'; userId: string }
  | { type: 'stroke:start'; stroke: Stroke }
  | { type: 'stroke:points'; strokeId: string; points: Point[] }
  | { type: 'stroke:end'; strokeId: string }
  | { type: 'cursor'; userId: string; x: number; y: number }
  | { type: 'clear' };