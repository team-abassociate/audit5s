import { ScrollView, Text } from 'react-native';
import { Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDateTime } from '@audit5s/domain';
import { Button, Card, ConfirmAction, Data, EmptyState, Label, Muted, Screen } from '../components/ui';
import { useRetrySync } from '../components/sync-status-bar';
import { useLocalDatabase } from '../lib/db/provider';
import {
  listStuckItems,
  listStuckPhotos,
  removeStuckPhoto,
  setAsideStuckItem,
  type StuckPhoto,
} from '../lib/db/stuck-photos.repository';
import { createThemedStyles } from '../lib/theme';

/**
 * Not synced: each photo whose automatic upload stopped, where it was taken and the server's
 * reason, with Retry for all and Remove for one (owner, 2026-11-30); and each other item the
 * server refused, what and where it is and why, with Set aside for one (owner, 2026-12-03:
 * "2 items need attention" never said which). Opened from the "could not be uploaded" popup
 * and from the red sync bar.
 */
export default function SyncIssuesScreen() {
  const styles = useStyles();
  const database = useLocalDatabase();
  const queryClient = useQueryClient();
  const stuck = useQuery({
    queryKey: ['local', 'stuck-photos'],
    queryFn: () => listStuckPhotos(database),
    refetchInterval: 5_000,
  });
  const retry = useRetrySync();
  const remove = useMutation({
    mutationFn: (photo: StuckPhoto) => removeStuckPhoto(database, photo),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['local'] }),
  });

  const others = useQuery({
    queryKey: ['local', 'stuck-items'],
    queryFn: () => listStuckItems(database),
    refetchInterval: 5_000,
  });
  const setAside = useMutation({
    mutationFn: (outboxId: string) => setAsideStuckItem(database, outboxId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['local'] }),
  });

  const photos = stuck.data ?? [];
  const items = others.data ?? [];
  return (
    <Screen>
      <Stack.Screen options={{ title: photos.length || !items.length ? 'Photos not uploaded' : 'Not synced' }} />
      <ScrollView contentContainerStyle={styles.content}>
        {stuck.isLoading || others.isLoading ? null : photos.length === 0 && items.length === 0 ? (
          <EmptyState title="Everything is synced" detail="Nothing is waiting on this phone." />
        ) : null}
        {items.length ? (
          <>
            <Label>{`${items.length} item${items.length === 1 ? '' : 's'} the server did not accept`}</Label>
            <Muted>
              The server refused these, so this phone stopped sending them. Tap Retry if the reason
              may have changed. If it will not (the audit was cancelled, for example), set the item
              aside: the phone stops sending it, and the server keeps its copy for review.
            </Muted>
            <Button
              testID="stuck-items-retry"
              icon="sync"
              title={retry.isPending ? 'Retrying…' : 'Retry'}
              busy={retry.isPending}
              onPress={() => retry.mutate()}
            />
            {items.map((item) => (
              <Card key={item.outboxId}>
                <Label>{item.place ? `${item.what} · ${item.place}` : item.what}</Label>
                <Data>{`Saved ${formatDateTime(item.createdAt)}`}</Data>
                <Text style={styles.reason}>{`Why: ${item.reason ?? 'no reason was given'}`}</Text>
                <ConfirmAction
                  compact
                  title="Set aside"
                  icon="delete"
                  question="This change did not reach the server, and this phone will stop sending it. Set it aside?"
                  confirmLabel="Set aside"
                  busy={setAside.isPending}
                  onConfirm={() => setAside.mutate(item.outboxId)}
                />
              </Card>
            ))}
          </>
        ) : null}
        {photos.length === 0 ? null : (
          <>
            <Muted>
              These photos are safe on this phone, but the automatic uploads have stopped. Check the
              connection and tap Retry upload. If a photo keeps failing for a reason that will not
              change (its audit is already closed, for example), remove it from this phone.
            </Muted>
            <Button
              testID="stuck-photos-retry"
              icon="sync"
              title={retry.isPending ? 'Retrying…' : 'Retry upload'}
              busy={retry.isPending}
              onPress={() => retry.mutate()}
            />
            {photos.map((photo) => (
              <Card key={`${photo.entityType}:${photo.entityId}`}>
                <Label>{photo.place ?? (photo.entityType === 'evidence' ? 'Audit photo' : 'Kaizen photo')}</Label>
                {photo.capturedAt ? <Data>{`Taken ${formatDateTime(photo.capturedAt)}`}</Data> : null}
                <Text style={styles.reason}>{`Why: ${photo.reason ?? 'no reason was given'}`}</Text>
                <ConfirmAction
                  compact
                  title="Remove from this phone"
                  icon="delete"
                  question="This photo has not reached the server and will not, once removed. It leaves this phone for good. Remove it?"
                  confirmLabel="Remove photo"
                  busy={remove.isPending}
                  onConfirm={() => remove.mutate(photo)}
                />
              </Card>
            ))}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const useStyles = createThemedStyles((theme) => ({
  content: { gap: theme.space.md, padding: theme.space.md },
  reason: { color: theme.color.ink2, fontSize: 14 },
}));
