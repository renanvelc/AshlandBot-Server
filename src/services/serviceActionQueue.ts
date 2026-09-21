const serviceActionQueues = new Map<string, Promise<void>>();

export async function enqueueServiceAction<T>(
  channelId: string,
  task: () => Promise<T> | T,
): Promise<T> {
  const previous = serviceActionQueues.get(channelId) ?? Promise.resolve();
  const resultPromise = previous.catch(() => undefined).then(task);
  const completion = resultPromise.then(
    () => undefined,
    () => undefined,
  );

  serviceActionQueues.set(channelId, completion);

  try {
    return await resultPromise;
  } finally {
    if (serviceActionQueues.get(channelId) === completion) {
      serviceActionQueues.delete(channelId);
    }
  }
}
