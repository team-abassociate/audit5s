import { ScrollView, Text } from 'react-native';
import { Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDateTime } from '@audit5s/domain';
import { Button, Card, ConfirmAction, Data, EmptyState, Label, Muted, Screen } from '../components/ui';
import { useRetrySync } from '../components/sync-status-bar';
import { useLocalDatabase } from '../lib/db/provider';
import { listStuckPhotos, removeStuckPhoto, type StuckPhoto } from '../lib/db/stuck-photos.repository';
import { createThemedStyles } from '../lib/theme';

/**
 * Photos not uploaded: each photo whose automatic upload stopped, where it was taken and the
 * server's reason, with Retry for all and Remove for one (owner, 2026-11-30). Opened from the
 * "could not be uploaded" popup and from the red sync bar.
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

  const photos = stuck.data ?? [];
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Photos not uploaded' }} />
      <ScrollView contentContainerStyle={styles.content}>
        {stuck.isLoading ? null : photos.length === 0 ? (
          <EmptyState title="Every photo is uploaded" detail="Nothing is waiting on this phone." />
        ) : (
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
