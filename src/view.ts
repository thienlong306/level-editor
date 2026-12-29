import type { Point, Scene, Thing } from './scene';

/** What a view tells the rest of the tool. */
export interface ViewEvents {
  /** The user clicked on a thing, or on nothing. */
  pick(key: string | null): void;
  /** A drag of the selected thing starts. */
  dragStart(): void;
  /** The place where the drag wants the thing to be. */
  dragTo(to: Point): void;
  /** The same for a dot of the selected thing, see Handle. {@code free} is true while Shift is held. */
  handleTo(name: string, to: Point, free: boolean): void;
  /** The address of a file by its path from the folder of the scene, or null when it is not there. */
  file(path: string): string | null;
  /** A file is there but cannot be read. */
  broken(path: string): void;
}

/** The middle part of the tool: it shows one scene. There is one for 2D scenes and one for 3D scenes. */
export interface View {
  /** Shows the scene after a change. Things may have come or gone. */
  update(scene: Scene, things: Thing[]): void;
  /** A new object looks like another one, whose files are loaded already. */
  alias(id: string, from: string): void;
  /** Loads the files of an object again, or with null those of the whole scene. */
  reload(id: string | null): Promise<void>;
  /** The size of a picture that is loaded, by the path of its file. */
  size(path: string): { width: number; height: number } | undefined;
  /** The part of a thing that no piece covers (0 to 1), or null when it is not known. */
  seen(t: Thing): number | null;
  /** What scene.json needs so that the scene opens with the view that is shown now. */
  startNow(): Pick<Scene, 'start_zoom' | 'start_at' | 'camera'>;
  /** The part of a 2D scene that a device shows first, or null for none. A 3D view gets the shape of the device from the page. */
  showDevice(device: Device | null): void;
  /** A picture of the scene for the level select. */
  thumbnail(width: number, height: number): Promise<Blob>;
  /** A picture for an agent: the whole scene from the front (2D) or from above (3D), or a 3D scene from one side. */
  picture(o: PictureOptions): Promise<Blob>;
  /** The size of a model as it stands in the file (metres). */
  modelSize?(id: string): { x: number; y: number; z: number } | null;
  /** Makes the picture of an object for the list from its picture or its model. */
  icon(from: Blob): Promise<Blob>;
  /** Moves everything along its path, or puts it back. */
  play(on: boolean): void;
  /** The names of the clips in the model of an object. */
  clips(id: string): string[];
  select(key: string | null): void;
  /** Shows the scene as the player sees it when it opens (3D), or the whole scene (2D). */
  startView(): void;
  setOption(name: 'hits' | 'paths' | 'surface' | 'limits', on: boolean): void;
  /** The height of the surface below the selected thing, or null in 2D. */
  heightBelow(t: Thing): number | null;
  /** The number of triangles in a 3D scene. */
  triangles?(): number;
  destroy(): void;
}

/** A drag starts when the pointer has moved this far (pixels); less is a click. */
export const CLICK_SLACK = 4;

/** What a picture for an agent shows. */
export interface PictureOptions {
  /** Lines with coordinates and the names of the things. */
  marks: boolean;
  /** Only these things get a name; without the list all objects to find do. */
  ids?: string[];
  /** 3D: looks from this side instead of from above. */
  side?: { turn: number; tilt: number; zoom: number };
}

/** The size of the place for the scene on a device, in the units of the game. */
export interface Device { width: number; height: number }

export const objectFile = (id: string, name: string): string => `objects/${id}/${name}`;
export const imageFile = (name: string): string => `images/${name}`;
/** The address of a file on the disk. */
export const fileUrl = (scene: string, path: string): string => `/api/files/${[scene, ...path.split('/')].map(encodeURIComponent).join('/')}`;
export const toBlob = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((yes, no) => canvas.toBlob((b) => (b ? yes(b) : no(new Error('Không chụp được ảnh'))), 'image/png'));
/** The color of the points of a path that can be dragged. */
export const PATH_COLOR = '#4db2ff';

