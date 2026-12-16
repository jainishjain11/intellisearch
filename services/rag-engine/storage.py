import os
from functools import lru_cache


@lru_cache(maxsize=1)
def object_store():
    mode = os.getenv("UPLOAD_STORAGE", "local")
    if mode == "local" and os.getenv("APP_ENV") != "production":
        return None
    if mode != "s3":
        raise RuntimeError("Production requires S3 upload storage")
    import boto3
    from botocore.config import Config

    endpoint = os.environ["S3_ENDPOINT_URL"]
    if os.getenv("APP_ENV") == "production" and not endpoint.startswith("https://"):
        raise RuntimeError("Production object storage requires HTTPS")
    for name in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "S3_BUCKET"):
        if not os.environ.get(name):
            raise RuntimeError(f"Missing storage setting: {name}")
    return boto3.client("s3", endpoint_url=endpoint,
                        region_name=os.getenv("AWS_REGION", "auto"),
                        config=Config(signature_version="s3v4", connect_timeout=5, read_timeout=15,
                                      request_checksum_calculation="when_required",
                                      s3={"addressing_style": "path"})), os.environ["S3_BUCKET"]


def validate_storage():
    store = object_store()
    if store:
        client, bucket = store
        client.head_bucket(Bucket=bucket)
