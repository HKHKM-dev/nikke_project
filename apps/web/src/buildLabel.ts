/** 版の表記（ビルドのときに埋め込む。テストなど埋め込まないときは空） */
export const BUILD_LABEL: string = import.meta.env.VITE_BUILD_LABEL ?? '';
