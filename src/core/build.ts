declare const __COLLECTION_BUILD_ID__: string;

export const EXTENSION_BUILD_ID = (
  typeof __COLLECTION_BUILD_ID__ === 'string'
    ? __COLLECTION_BUILD_ID__
    : 'collection-test'
);
