// d3-force-3d는 타입 선언을 번들하지 않는다. 현재 쓰는 것만 부분 선언한다 —
// 다른 힘을 import하게 되면 여기에 추가할 것.
declare module "d3-force-3d" {
  export function forceCollide(radius?: number | ((node: any) => number)): any;
  export function forceX(x?: number | ((node: any) => number)): any;
  export function forceY(y?: number | ((node: any) => number)): any;
  export function forceManyBody(): any;
  export function forceRadial<T = any>(radius: number | ((n: T) => number), x?: number, y?: number): any;
}
