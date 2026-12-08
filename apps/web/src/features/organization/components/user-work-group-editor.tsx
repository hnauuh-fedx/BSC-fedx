import { useEffect, useId, useState } from 'react';
import { PencilIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { PermissionGate } from '../../auth/components/permission-gate';
import { ErrorState } from '../management-ui';
import { organizationApi, type User } from '../organization-api';
import { workGroupsApi, type WorkGroup } from '../work-groups-api';

type EditorProps = { user: User; onSaved: () => void };
const UNASSIGNED = 'NONE';

function WorkGroupDialog({ user, onSaved }: EditorProps) {
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<WorkGroup[]>([]);
  const [groupId, setGroupId] = useState(user.work_group_id ?? UNASSIGNED);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const fieldId = useId();

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setLoadFailed(false);
    setError('');
    workGroupsApi.list(user.department_id)
      .then(items => { if (active) setGroups(items); })
      .catch(cause => {
        if (!active) return;
        setLoadFailed(true);
        setError(cause instanceof Error ? cause.message : 'Không thể tải nhóm công việc.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, user.department_id, attempt]);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await organizationApi.updateUser(user.id, { workGroupId: groupId === UNASSIGNED ? null : groupId });
      setOpen(false);
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể cập nhật nhóm công việc.');
    } finally {
      setSaving(false);
    }
  };

  return <Dialog open={open} onOpenChange={next => {
    if (saving) return;
    if (next) setGroupId(user.work_group_id ?? UNASSIGNED);
    setOpen(next);
  }}>
    <DialogTrigger asChild>
      <Button type="button" size="icon-sm" variant="ghost" aria-label={`Đổi nhóm công việc của ${user.full_name}`}>
        <PencilIcon data-icon="inline-start" />
      </Button>
    </DialogTrigger>
    <DialogContent showCloseButton={!saving}>
      <DialogHeader>
        <DialogTitle>Đổi nhóm công việc</DialogTitle>
        <DialogDescription>{user.full_name} · {user.employee_code}{user.departments ? ` · ${user.departments.name}` : ''}</DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor={fieldId}>Nhóm công việc</FieldLabel>
        <Select value={groupId} onValueChange={setGroupId} disabled={loading || saving || loadFailed}>
          <SelectTrigger id={fieldId} className="w-full">
            <SelectValue placeholder={loading ? 'Đang tải…' : 'Chọn nhóm công việc'}/>
          </SelectTrigger>
          <SelectContent><SelectGroup>
            <SelectItem value={UNASSIGNED}>Chưa phân loại</SelectItem>
            {groups.map(group => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}
          </SelectGroup></SelectContent>
        </Select>
      </Field>
      {error && <ErrorState error={error} onRetry={loadFailed ? () => setAttempt(current => current + 1) : undefined}/>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>Hủy</Button>
        <Button type="button" disabled={loading || loadFailed || saving || groupId === (user.work_group_id ?? UNASSIGNED)}
          onClick={() => void save()}>
          {saving && <Spinner data-icon="inline-start"/>}
          Lưu nhóm
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function UserWorkGroupEditor({ user, onSaved }: EditorProps) {
  return <div className="flex items-center gap-1">
    <span>{user.work_group?.name ?? 'Chưa phân loại'}</span>
    <PermissionGate allOf={['user.update', 'work_group.assign']}>
      <WorkGroupDialog user={user} onSaved={onSaved} />
    </PermissionGate>
  </div>;
}
