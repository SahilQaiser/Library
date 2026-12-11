declare module "*/foliate-js/view.js" {
  export const makeBook: (file: File | string) => Promise<any>;
}

declare module "*/foliate-js/overlayer.js" {
  export const Overlayer: any;
}
declare module "*/foliate-js/epubcfi.js" {
  export const compare: (a: string, b: string) => number;
}
