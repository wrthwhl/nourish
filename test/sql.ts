import { FileSql } from '../server/sqlite.ts';

export const emptySql = () => new FileSql(':memory:');
