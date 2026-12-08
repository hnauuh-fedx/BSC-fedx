import { httpClient } from '../../lib/http-client';

export type WorkGroup = { id: string; name: string };

export const workGroupsApi = {
  departments: () => httpClient.get<Array<{ id: string; name: string }>>('/work-groups/departments'),
  list: (departmentId: string) => httpClient.get<WorkGroup[]>(`/work-groups?${new URLSearchParams({ departmentId })}`),
  create: (departmentId: string, name: string) => httpClient.post<WorkGroup>('/work-groups', { departmentId, name }),
  update: (id: string, name: string) => httpClient.patch<WorkGroup>(`/work-groups/${id}`, { name }),
  archive: (id: string) => httpClient.post<WorkGroup>(`/work-groups/${id}/archive`, {}),
};
