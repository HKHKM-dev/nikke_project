// 核（kernel.ts）の数の型。AssemblyScript では同じ名前の組み込みの型と変換になる（コンパイルするときは、核のこの import の行だけを外す。
// plan/design-wasm-sim.md 10 節）
export type f64 = number;
export type i32 = number;
export const f64 = (x: number | boolean): f64 => Number(x);
export const i32 = (x: number): i32 => x | 0;
