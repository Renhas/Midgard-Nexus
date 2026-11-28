import json

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.http import HttpResponseBadRequest, JsonResponse
from django.shortcuts import get_object_or_404, render
from django.urls import reverse
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from apps.vor_archives.registry import WORK_MODELS, WORK_TYPE_REGISTRY
from apps.vor_archives.models import UserWork
from apps.vor_archives.artworks.forms import (
    RelationsForm,
    UserWorkEditForm,
    UserWorkForm,
)
from apps.vor_archives.artworks.presenters import build_overlay_context
from apps.vor_archives.artworks.services import (
    create_and_attach_work,
    delete_user_works,
    get_user_collection,
    get_user_work,
    get_work,
    list_collection_segments,
    list_user_works,
    list_user_works_in_collection,
    save_work_with_relations,
)
from apps.vor_archives.artworks.services.catalog import all_attr_catalogs
from apps.vor_archives.prefetch import prefetch_work_with_user_work

from .utils import (
    parse_ids,
    artwork_list_params,
    get_work_form_class,
    parse_id_list,
    progress_meta_for_work,
    list_response,
)


@login_required
@require_GET
def artwork_list(request):
    params = artwork_list_params(request)
    collection = None
    direct = []
    nested = []
    if params.get("collection_id"):
        collection = get_user_collection(request.user, params["collection_id"])
        segments = list_collection_segments(request.user, collection, params)
        direct = segments["direct"]
        nested = segments["nested"]
        user_works = list_user_works_in_collection(request.user, params)
    else:
        user_works = list_user_works(request.user, params)
    return render(
        request,
        "vor_archives/partials/artworks/list/artwork_list.html",
        {
            "collection": collection,
            "user_works": user_works,
            "direct": direct,
            "nested": nested,
            "has_collection_items": bool(direct or nested),
        },
    )


def _bind_work_forms(request, work_form_class):
    post = request.POST.copy()
    for name in ("authors", "tags", "genres", "platforms", "owned_platforms"):
        ids = parse_id_list(request, name)
        post.setlist(name, [str(item) for item in ids])
    return post, work_form_class(post, request.FILES), RelationsForm(post)


def _work_created_payload(work, type_key, user_work=None):
    meta = progress_meta_for_work(work)
    return {
        "ok": True,
        "work_id": work.pk,
        "work_type": type_key,
        "title": work.title,
        "attached": user_work is not None,
        "user_work_id": user_work.pk if user_work is not None else None,
        "progressMax": meta["maximum"],
        "progressUnit": meta["unit"],
        "progressStep": meta["step"],
    }


def _validation_error_response(error):
    message = (
        " ".join(error.messages) if getattr(error, "messages", None) else str(error)
    )
    return JsonResponse(
        {"ok": False, "errors": {"__all__": [{"message": message}]}},
        status=400,
    )


@login_required
@require_http_methods(["GET", "POST"])
def artwork_add(request):
    if request.method == "POST":
        type_key = request.POST.get("work_type", "book")
        work_form_class = get_work_form_class(type_key)
        if work_form_class is None:
            return HttpResponseBadRequest("Неизвестный тип")
        _, work_form, relations_form = _bind_work_forms(request, work_form_class)

        if work_form.is_valid() and relations_form.is_valid():
            try:
                work = save_work_with_relations(
                    work_form, relations_form.cleaned_data["relations_json"]
                )
            except ValidationError as error:
                return _validation_error_response(error)
            return JsonResponse(_work_created_payload(work, type_key))
        return JsonResponse(
            {"ok": False, "errors": work_form.errors.get_json_data()},
            status=400,
        )

    return render(
        request,
        "vor_archives/partials/artworks/artwork_add.html",
        {
            "add_opts": {
                "saveUrl": reverse("vor_archives:artworks:add"),
                "saveAndAttachUrl": reverse("vor_archives:artworks:create_and_attach"),
                "searchUrl": reverse("vor_archives:artworks:search"),
                "previewUrl": reverse("vor_archives:artworks:preview"),
                "attachUrl": reverse("vor_archives:artworks:attach"),
                "listUrl": reverse("vor_archives:artworks:list"),
                "workUrlTemplate": reverse(
                    "vor_archives:artworks:work", args=["__type__", 0]
                ),
                "relationSearchUrl": reverse("vor_archives:artworks:relation_search"),
                "catalogs": all_attr_catalogs(),
            },
            "work_types": WORK_TYPE_REGISTRY.values(),
        },
    )


@login_required
@require_POST
def artwork_create_and_attach(request):
    type_key = request.POST.get("work_type", "book")
    work_form_class = get_work_form_class(type_key)
    if work_form_class is None:
        return HttpResponseBadRequest("Неизвестный тип")

    post, work_form, relations_form = _bind_work_forms(request, work_form_class)
    user_work_form = UserWorkForm(post)

    work_valid = work_form.is_valid()
    relations_valid = relations_form.is_valid()
    user_work_valid = user_work_form.is_valid()

    if work_valid and relations_valid and user_work_valid:
        try:
            work, user_work = create_and_attach_work(
                request.user,
                work_form,
                relations_form.cleaned_data["relations_json"],
                user_work_form,
            )
        except ValidationError as error:
            return _validation_error_response(error)
        return JsonResponse(_work_created_payload(work, type_key, user_work))

    errors = work_form.errors.get_json_data()
    errors.update(user_work_form.errors.get_json_data())
    return JsonResponse({"ok": False, "errors": errors}, status=400)


@login_required
@require_http_methods(["GET", "POST"])
def artwork_detail(request, uw_id):
    user_work = get_object_or_404(UserWork, pk=uw_id, user=request.user)
    work = user_work.work
    if work is None:
        return HttpResponseBadRequest("Произведение не найдено")
    return artwork_overlay_response(request, work, user_work)


@login_required
@require_http_methods(["GET", "POST"])
def artwork_work(request, type_key, work_id):
    if type_key not in WORK_MODELS:
        return HttpResponseBadRequest("Неизвестный тип")
    work = get_work(type_key, work_id)
    user_work = get_user_work(request.user, work)
    return artwork_overlay_response(request, work, user_work)


@login_required
@require_POST
def artwork_delete(request):
    ids = parse_ids(request)
    user_works = list(UserWork.objects.filter(user=request.user, pk__in=ids))
    single_title = (
        user_works[0].work.title
        if len(user_works) == 1 and user_works[0].work is not None
        else ""
    )
    deleted_count = delete_user_works(request.user, ids)
    return list_response(
        request,
        {
            "vor:close-overlay": True,
            "vor:artworks-deleted": {"count": deleted_count, "title": single_title},
        },
    )


def artwork_overlay_response(request, work, user_work=None):
    type_key = prefetch_work_with_user_work(work, user_work)
    work_form_class = get_work_form_class(type_key)

    if request.method == "POST":
        if not request.user.is_staff:
            return HttpResponseBadRequest("Недостаточно прав")
        post = request.POST.copy()
        for name in ("authors", "tags", "genres", "platforms"):
            ids = parse_id_list(request, name)
            post.setlist(name, [str(item) for item in ids])

        old_title = work.title
        work_form = work_form_class(post, request.FILES, instance=work)
        relations_form = RelationsForm(post)

        if work_form.is_valid() and relations_form.is_valid():
            changed_fields = [
                str(work_form.fields[name].label)
                for name in work_form.changed_data
                if name in work_form.fields and name != "title"
            ]
            if (
                work_form.data.get("cover_clear") == "1"
                and "Обложка" not in changed_fields
            ):
                changed_fields.append("Обложка")
            try:
                saved = save_work_with_relations(
                    work_form,
                    relations_form.cleaned_data["relations_json"],
                    user_work,
                )
            except ValidationError as error:
                work_form.add_error(None, error)
            else:
                prefetch_work_with_user_work(saved, user_work)
                response = render(
                    request,
                    "vor_archives/partials/artworks/overlay/artwork_overlay.html",
                    build_overlay_context(
                        request,
                        saved,
                        user_work,
                        work_form_class(instance=saved),
                        UserWorkEditForm(instance=user_work)
                        if user_work is not None
                        else None,
                    ),
                )
                response["HX-Trigger"] = json.dumps(
                    {
                        "vor:reload-list": True,
                        "vor:work-saved": {
                            "oldTitle": old_title,
                            "title": saved.title,
                            "changedFields": changed_fields,
                        },
                    }
                )
                return response

        return render(
            request,
            "vor_archives/partials/artworks/overlay/artwork_overlay.html",
            build_overlay_context(
                request,
                work,
                user_work,
                work_form,
                UserWorkEditForm(instance=user_work) if user_work is not None else None,
                editing=True,
                global_edit=True,
            ),
        )

    start_editing = (
        request.method == "GET"
        and request.GET.get("edit") == "1"
        and request.user.is_staff
    )
    return render(
        request,
        "vor_archives/partials/artworks/overlay/artwork_overlay.html",
        build_overlay_context(
            request,
            work,
            user_work,
            work_form_class(instance=work),
            UserWorkEditForm(instance=user_work) if user_work is not None else None,
            editing=start_editing,
            global_edit=start_editing,
        ),
    )
