import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ConfirmButton, EmptyState, ErrorState, LoadingState, PageHeader } from '../management-ui';
import { workGroupsApi, type WorkGroup } from '../work-groups-api';

export function WorkGroupsPage() {
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [departmentId, setDepartmentId] = useState('');
  const [groups, setGroups] = useState<WorkGroup[]>([]);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<WorkGroup | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    workGroupsApi.departments().then(items => {
      if (!active) return;
      setDepartments(items);
      setDepartmentId(items[0]?.id ?? '');
      setLoading(Boolean(items.length));
    }).catch(cause => {
      if (!active) return;
      setError(cause instanceof Error ? cause.message : 'Không thể tải phòng ban.');
      setLoading(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!departmentId) return;
    let active = true;
    setLoading(true);
    workGroupsApi.list(departmentId).then(items => {
      if (active) setGroups(items);
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : 'Không thể tải nhóm công việc.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [departmentId, reload]);

  const resetForm = () => { setEditing(null); setName(''); };
  const mutate = async (operation: () => Promise<WorkGroup>) => {
    setSaving(true);
    setError('');
    try {
      await operation();
      resetForm();
      setReload(value => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể cập nhật nhóm công việc.');
    } finally {
      setSaving(false);
    }
  };

  return <main className="flex flex-col gap-6">
    <PageHeader title="Nhóm công việc"/>
    {error && <ErrorState error={error}/>}
    <Card>
      <CardHeader><CardTitle>Danh mục theo phòng ban</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field>
          <FieldLabel htmlFor="work-group-department">Phòng ban</FieldLabel>
          <Select value={departmentId} onValueChange={value => {
            resetForm();
            setError('');
            setGroups([]);
            setDepartmentId(value);
          }} disabled={saving || !departments.length}>
            <SelectTrigger id="work-group-department"><SelectValue placeholder="Chọn phòng ban"/></SelectTrigger>
            <SelectContent><SelectGroup>{departments.map(item => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectGroup></SelectContent>
          </Select>
        </Field>
        {departmentId && <form onSubmit={event => {
          event.preventDefault();
          if (name.trim()) void mutate(() => editing ? workGroupsApi.update(editing.id, name.trim()) : workGroupsApi.create(departmentId, name.trim()));
        }}>
          <FieldGroup className="flex-row flex-wrap items-end">
            <Field className="max-w-md">
              <FieldLabel htmlFor="work-group-name">Tên nhóm công việc</FieldLabel>
              <Input id="work-group-name" value={name} onChange={event => setName(event.target.value)} required maxLength={100} disabled={saving}/>
            </Field>
            <Button type="submit" disabled={saving || loading || !name.trim()}>{editing ? 'Lưu thay đổi' : 'Thêm nhóm'}</Button>
            {editing && <Button type="button" variant="outline" onClick={resetForm} disabled={saving}>Hủy</Button>}
          </FieldGroup>
        </form>}
        {loading ? <LoadingState/> : groups.length ? <Table>
          <TableHeader><TableRow><TableHead>Nhóm công việc</TableHead><TableHead className="text-right">Thao tác</TableHead></TableRow></TableHeader>
          <TableBody>{groups.map(group => <TableRow key={group.id}>
            <TableCell>{group.name}</TableCell>
            <TableCell>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" disabled={saving} onClick={() => { setEditing(group); setName(group.name); }}>Sửa</Button>
                <ConfirmButton tone="destructive" disabled={saving} message={`Xóa nhóm công việc “${group.name}”?`}
                  onConfirm={() => mutate(() => workGroupsApi.archive(group.id))}>Xóa</ConfirmButton>
              </div>
            </TableCell>
          </TableRow>)}</TableBody>
        </Table> : <EmptyState message={departmentId ? 'Phòng ban chưa có nhóm công việc.' : 'Bạn chưa có phòng ban để quản lý nhóm công việc.'}/>}
      </CardContent>
    </Card>
  </main>;
}
