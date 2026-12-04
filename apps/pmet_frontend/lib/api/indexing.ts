import { client, unwrap } from './client';

export const indexingApi = {
  list: () => unwrap(client.GET('/api/indexing')),

  speciesDetail: (species: string) =>
    unwrap(client.GET('/api/indexing/{species}', { params: { path: { species } } })),

  motifDbDetail: (species: string, motifDb: string) =>
    unwrap(client.GET('/api/indexing/{species}/{motif_db}', {
      params: { path: { species, motif_db: motifDb } },
    })),

  genomes: () => unwrap(client.GET('/api/indexing/genomes')),

  motifDatabases: () => unwrap(client.GET('/api/indexing/motif-databases')),
};
