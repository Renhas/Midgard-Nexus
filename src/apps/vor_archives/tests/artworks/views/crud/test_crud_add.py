"""Tests for artwork_add view: new work form for book, film and game types."""

import json

import pytest
from django.contrib.contenttypes.models import ContentType
from django.urls import reverse

from datetime import date
from decimal import Decimal

from apps.vor_archives.constants import UserWorkStatusChoices
from apps.vor_archives.models import Book, Film, Game, UserWork, WorkRelation
from apps.vor_archives.tests.factories import (
    BookGenreFactory,
    PersonFactory,
    PlatformFactory,
    TagFactory,
)


pytestmark = pytest.mark.django_db


# ─── artwork_add ────────────────────────────────────────────────────────────


def test_add_requires_login(client):
    response = client.get(reverse("vor_archives:artworks:add"))
    assert response.status_code == 302


def test_add_get_context(client_logged_in):
    response = client_logged_in.get(reverse("vor_archives:artworks:add"))
    assert response.status_code == 200
    add_opts = response.context["add_opts"]
    assert "saveUrl" in add_opts
    assert "saveAndAttachUrl" in add_opts
    assert "searchUrl" in add_opts
    assert "previewUrl" in add_opts
    assert "attachUrl" in add_opts
    assert "listUrl" in add_opts
    assert "relationSearchUrl" in add_opts
    assert "catalogs" in add_opts


def test_add_post_unknown_type_400(client_logged_in):
    response = client_logged_in.post(
        reverse("vor_archives:artworks:add"), {"work_type": "nope"}
    )
    assert response.status_code == 400


def test_add_post_valid_book_creates_work(client_logged_in):
    response = client_logged_in.post(
        reverse("vor_archives:artworks:add"),
        {"work_type": "book", "title": "New Book", "pages": "100"},
    )
    assert response.status_code == 200
    payload = json.loads(response.content)
    assert payload["ok"] is True
    assert payload["work_type"] == "book"
    assert payload["title"] == "New Book"
    assert payload["progressMax"] == 100
    assert payload["progressUnit"] == "стр."
    assert payload["progressStep"] == 1
    assert Book.objects.filter(pk=payload["work_id"]).exists()


def test_add_post_invalid_book_returns_form_errors(client_logged_in):
    response = client_logged_in.post(
        reverse("vor_archives:artworks:add"),
        {"work_type": "book", "title": "", "pages": ""},
    )
    assert response.status_code == 400
    payload = json.loads(response.content)
    assert payload["ok"] is False
    assert "title" in payload["errors"]
    assert "pages" in payload["errors"]


def test_add_post_movie_form_clears_episode_count(client_logged_in):
    response = client_logged_in.post(
        reverse("vor_archives:artworks:add"),
        {
            "work_type": "film",
            "title": "New Movie",
            "duration_minutes": "120",
            "film_type": "movie",
            "episode_count": "5",
        },
    )
    assert response.status_code == 200
    payload = json.loads(response.content)

    film = Film.objects.get(pk=payload["work_id"])
    assert film.episode_count is None


# ─── artwork_add: type-specific ─────────────────────────────────────────────


def test_add_post_tv_show(client_logged_in):
    response = client_logged_in.post(
        reverse("vor_archives:artworks:add"),
        {
            "work_type": "film",
            "title": "New Show",
            "duration_minutes": "60",
            "film_type": "tv_show",
            "episode_count": "10",
        },
    )
    assert response.status_code == 200
    payload = json.loads(response.content)
    assert payload["ok"] is True
    assert payload["progressMax"] == 10
    assert payload["progressUnit"] == "эп."
    assert payload["progressStep"] == 1


def test_add_post_game(client_logged_in):
    response = client_logged_in.post(
        reverse("vor_archives:artworks:add"),
        {"work_type": "game", "title": "New Game"},
    )
    assert response.status_code == 200
    payload = json.loads(response.content)
    assert payload["ok"] is True
    assert payload["progressMax"] is None
    assert payload["progressUnit"] == "ч."
    assert payload["progressStep"] == 0.5


def test_add_post_with_m2m_and_relations(client_logged_in, book):
    person = PersonFactory()
    tag = TagFactory()
    genre = BookGenreFactory()
    response = client_logged_in.post(
        reverse("vor_archives:artworks:add"),
        {
            "work_type": "book",
            "title": "New Book",
            "pages": "100",
            "authors": [str(person.pk)],
            "tags": [str(tag.pk)],
            "genres": [str(genre.pk)],
            "relations_json": json.dumps(
                [
                    {
                        "type_key": "book",
                        "work_id": book.pk,
                        "relation_type": "sequel",
                    }
                ]
            ),
        },
    )
    assert response.status_code == 200
    payload = json.loads(response.content)
    new_book = Book.objects.get(pk=payload["work_id"])
    assert list(new_book.authors.all()) == [person]
    assert list(new_book.tags.all()) == [tag]
    assert list(new_book.genres.all()) == [genre]
    ct = ContentType.objects.get_for_model(Book)
    assert WorkRelation.objects.filter(
        source_content_type=ct,
        source_object_id=new_book.pk,
        target_content_type=ct,
        target_object_id=book.pk,
    ).exists()


def test_add_post_malformed_authors_list(client_logged_in):
    person = PersonFactory()
    response = client_logged_in.post(
        reverse("vor_archives:artworks:add"),
        {
            "work_type": "book",
            "title": "New Book",
            "pages": "100",
            "authors": f"abc,,{person.pk}",
        },
    )
    assert response.status_code == 200
    payload = json.loads(response.content)
    new_book = Book.objects.get(pk=payload["work_id"])
    assert list(new_book.authors.all()) == [person]


@pytest.mark.parametrize(
    "relations_json",
    [
        pytest.param("{bad", id="invalid-json"),
        pytest.param('"string"', id="not-a-list"),
        pytest.param("[1, 2]", id="list-of-non-dicts"),
        pytest.param('[{"id": "abc"}]', id="invalid-id-string"),
    ],
)
def test_add_post_malformed_relations_json_ok(client_logged_in, relations_json):
    response = client_logged_in.post(
        reverse("vor_archives:artworks:add"),
        {
            "work_type": "book",
            "title": "New Book",
            "pages": "100",
            "relations_json": relations_json,
        },
    )
    assert response.status_code == 200
    payload = json.loads(response.content)
    assert payload["ok"] is True
    assert payload["attached"] is False
    assert payload["user_work_id"] is None


# ─── artwork_create_and_attach ──────────────────────────────────────────────


def test_create_and_attach_requires_login(client):
    response = client.post(reverse("vor_archives:artworks:create_and_attach"))
    assert response.status_code == 302


def test_create_and_attach_unknown_type_400(client_logged_in):
    response = client_logged_in.post(
        reverse("vor_archives:artworks:create_and_attach"), {"work_type": "nope"}
    )
    assert response.status_code == 400


def test_create_and_attach_creates_work_and_user_work(client_logged_in, user):
    response = client_logged_in.post(
        reverse("vor_archives:artworks:create_and_attach"),
        {
            "work_type": "book",
            "title": "Tracked Book",
            "pages": "250",
            "status": UserWorkStatusChoices.IN_PROGRESS,
            "rating": "9",
            "progress": "500",
            "is_hidden": "1",
        },
    )
    assert response.status_code == 200
    payload = json.loads(response.content)
    assert payload["ok"] is True
    assert payload["attached"] is True
    assert payload["user_work_id"] is not None

    book = Book.objects.get(pk=payload["work_id"])
    uw = UserWork.objects.get(pk=payload["user_work_id"], user=user)
    assert uw.work == book
    assert uw.status == UserWorkStatusChoices.IN_PROGRESS
    assert uw.rating == 9
    assert uw.progress == Decimal("250.0")
    assert uw.is_hidden is True


def test_create_and_attach_completed_preserves_explicit_completions(
    client_logged_in, user
):
    response = client_logged_in.post(
        reverse("vor_archives:artworks:create_and_attach"),
        {
            "work_type": "book",
            "title": "Re-read Book",
            "pages": "120",
            "status": UserWorkStatusChoices.COMPLETED,
            "progress": "120",
            "times_completed": "3",
            "last_completed_date": "2025-05-10",
        },
    )
    assert response.status_code == 200
    payload = json.loads(response.content)
    uw = UserWork.objects.get(pk=payload["user_work_id"], user=user)
    assert uw.times_completed == 3
    assert uw.last_completed_date == date(2025, 5, 10)


def test_create_and_attach_filters_owned_platforms_to_work_platforms(
    client_logged_in, user
):
    pc = PlatformFactory(name="PC")
    ps5 = PlatformFactory(name="PS5")
    response = client_logged_in.post(
        reverse("vor_archives:artworks:create_and_attach"),
        {
            "work_type": "game",
            "title": "Tracked Game",
            "platforms": [str(pc.pk)],
            "owned_platforms": [str(pc.pk), str(ps5.pk)],
        },
    )
    assert response.status_code == 200
    payload = json.loads(response.content)
    game = Game.objects.get(pk=payload["work_id"])
    uw = UserWork.objects.get(pk=payload["user_work_id"], user=user)
    assert list(game.platforms.all()) == [pc]
    assert list(uw.owned_platforms.all()) == [pc]


def test_create_and_attach_invalid_user_tracking_rolls_back_work_creation(
    client_logged_in,
):
    response = client_logged_in.post(
        reverse("vor_archives:artworks:create_and_attach"),
        {
            "work_type": "book",
            "title": "Should Not Exist",
            "pages": "100",
            "rating": "99",
        },
    )
    assert response.status_code == 400
    payload = json.loads(response.content)
    assert payload["ok"] is False
    assert "rating" in payload["errors"]
    assert not Book.objects.filter(title="Should Not Exist").exists()
