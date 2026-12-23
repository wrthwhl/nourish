import { Watched } from '../server/tables.ts';
import { FileSql } from '../server/sqlite.ts';

export const emptySql = () => new Watched(new FileSql(':memory:'));
