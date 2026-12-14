from django.urls import path

from . import api

urlpatterns = [
    path("auth/csrf/", api.csrf),
    path("auth/login/", api.sign_in),
    path("auth/logout/", api.sign_out),
    path("auth/me/", api.me),
    path("city/", api.city),
    path("vehicle/", api.vehicle),
    path("trips/", api.trips),
    path("route/", api.plan_route),
    path("control/", api.control),
    path("device/<uuid:vehicle_id>/state/", api.device_state),
    path("device/<uuid:vehicle_id>/telemetry/", api.ingest_telemetry),
]
