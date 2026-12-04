export interface DemoJobData {
  message: string;
}

export interface IJobQueue<TData> {
  enqueue(data: TData, jobId?: string): Promise<string>;
}
