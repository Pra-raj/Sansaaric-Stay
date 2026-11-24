from rest_framework.exceptions import APIException


class Conflict(APIException):
    status_code = 409
    default_detail = "Conflict."
    default_code = "conflict"


class InvalidMediaFile(APIException):
    status_code = 400
    default_detail = "Unsupported media file."
    default_code = "invalid_media_file"


class PayloadTooLarge(APIException):
    status_code = 413
    default_detail = "File is too large."
    default_code = "payload_too_large"
