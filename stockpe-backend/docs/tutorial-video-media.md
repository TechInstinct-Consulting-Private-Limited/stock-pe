# Tutorial video media setup

Tutorial video files are stored in a private S3 bucket. The API never accepts the video bytes: it issues a short-lived direct-upload URL to the Super Admin console and a separate short-lived playback URL to signed-in app users.

## Required deployment configuration

Set these deployment environment variables through the server's secret manager or service configuration (never commit them):

```text
AWS_REGION=ap-south-1
TUTORIAL_MEDIA_BUCKET=marketpe-private-tutorial-media
TUTORIAL_MEDIA_PREFIX=tutorials
```

The backend runtime must use an IAM role with only these actions on the configured prefix:

```text
s3:PutObject
s3:GetObject
s3:HeadObject
```

The bucket must remain private. Enable default encryption and block public access. Lifecycle old/replaced video objects into an archive or deletion policy only after a defined retention period.

## Browser upload CORS

Allow the Admin Console origin to upload MP4 files directly to the bucket. Replace the origin with the deployed console URL:

```json
[
  {
    "AllowedOrigins": ["https://admin.13.126.195.235.nip.io"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": [],
    "MaxAgeSeconds": 300
  }
]
```

## Deployment order

1. Apply migration `027_profile_tutorial_video_media.sql`.
2. Configure the private bucket, IAM role, CORS rule, and deployment variables.
3. Deploy backend and Admin Console.
4. Deploy a new app build containing `expo-video`.

Do not publish a tutorial until the MP4 upload completes successfully. The app uses a native in-app player and does not redirect to YouTube or a browser.
