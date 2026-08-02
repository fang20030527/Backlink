export const MAX_PAGE_SIZE = 100;

export interface PageQuery {
  page: number;
  pageSize: number;
}

export interface PagedResult<T> extends PageQuery {
  rows: T[];
  total: number;
}

export function validatePageQuery(query: PageQuery): PageQuery {
  if (!Number.isInteger(query.page) || query.page < 0) {
    throw new Error('页码必须是非负整数');
  }
  if (
    !Number.isInteger(query.pageSize)
    || query.pageSize < 1
    || query.pageSize > MAX_PAGE_SIZE
  ) {
    throw new Error(`每页数量必须在 1 到 ${MAX_PAGE_SIZE} 之间`);
  }
  return query;
}

export function pageRows<T>(
  rows: T[],
  query: PageQuery,
): PagedResult<T> {
  const { page, pageSize } = validatePageQuery(query);
  const offset = page * pageSize;
  return {
    rows: rows.slice(offset, offset + pageSize),
    total: rows.length,
    page,
    pageSize,
  };
}
