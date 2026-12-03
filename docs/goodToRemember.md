- build the packages/application first to avoid typescript errors ( @scraper/infrastructure depends on the build of @scraper/application)
- @apps/api depends on @scraper/application and @scrapper/infrastructure
- application > infrastructure > api

DemoJobController
|
v
EnqueueDemoJobUseCase
|
v
IJobQueue<DemoJobData>
^
|
BullMQJobQueue<DemoJobData>
|
v
Redis

# Crawl lifecycle

admin starts a crawl
->
postgres transaction ( create crawl - create task - create outbox event)
->
outbox dispatcher ( publishes durable pending work )
->
bullmq + redis
->
worker processes page ( validate - fetch - parse - hash - store )
->
success ( persists and discover more url ) OR failure ( retry or dead letter queue )
