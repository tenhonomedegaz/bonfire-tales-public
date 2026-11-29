"""Verified billing identity regressions, using fictitious records only."""
import sys

ISOLATED = __name__ == '__main__' and '--isolated' in sys.argv
if ISOLATED:
    import os
    os.environ['DJANGO_SECRET_KEY'] = 'isolated-payment-tests'
    os.environ['POSTGRES_URL'] = 'postgresql://unused:unused@127.0.0.1:1/unused'
    os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'bonfire.settings')
    from bonfire import settings as project_settings
    project_settings.DATABASES = {'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': ':memory:'}}
    project_settings.SECRET_KEY = 'isolated-payment-tests'
    project_settings.PASSWORD_HASHERS = ['django.contrib.auth.hashers.MD5PasswordHasher']
    project_settings.ALLOWED_HOSTS = ['testserver']
    import django
    django.setup()

from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core import signing
from django.db import connection
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from .models import BotMember, BotTransaction
from .views import _reconcile_user_payment_identity


class PaymentIdentityTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.created_tables = []
        with connection.schema_editor() as editor:
            for model in (BotMember, BotTransaction):
                if model._meta.db_table not in connection.introspection.table_names():
                    editor.create_model(model)
                    cls.created_tables.append(model)
        super().setUpClass()

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        with connection.schema_editor() as editor:
            for model in reversed(cls.created_tables):
                editor.delete_model(model)

    def setUp(self):
        self.owner = get_user_model().objects.create_user(
            'billing-example', email='verified@example.test', password='example-only')
        self.owner.profile.discord_user_id = '100000000000000001'
        self.owner.profile.email_verified = True
        self.owner.profile.save(update_fields=['discord_user_id', 'email_verified'])
        now = timezone.now()
        self.member = BotMember.objects.create(
            id='example-member', discordUserId=self.owner.profile.discord_user_id,
            discordUserTag='Example', email='previous@example.test',
            tokenMission=3, tokenXpBoost=4, tokenSuperboost=5,
            createdAt=now, updatedAt=now)
        self.purchase = BotTransaction.objects.create(
            id='example-payment', transactionCode='example-code',
            email=self.owner.email, subscriptionPlan='colaborador-duque-1m',
            subscriptionPeriod='MONTHLY', paymentDate=now,
            expirationDate=now + timedelta(days=30), status=1,
            grossAmount=39.9, netAmount=39.9, createdAt=now, updatedAt=now)

    def reconcile(self):
        return _reconcile_user_payment_identity(self.owner)

    def assert_untouched(self):
        self.member.refresh_from_db()
        self.purchase.refresh_from_db()
        self.assertEqual(self.member.email, 'previous@example.test')
        self.assertEqual((self.member.tokenMission, self.member.tokenXpBoost, self.member.tokenSuperboost), (3, 4, 5))
        self.assertFalse(self.purchase.claimed)

    def test_verified_email_repairs_same_discord_and_claims_exactly_once(self):
        result = self.reconcile()
        self.assertEqual(result.pk, self.member.pk)
        self.reconcile()
        self.member.refresh_from_db()
        self.purchase.refresh_from_db()
        self.assertEqual(self.member.email, self.owner.email)
        self.assertEqual((self.member.tokenMission, self.member.tokenXpBoost, self.member.tokenSuperboost), (4, 5, 5))
        self.assertTrue(self.purchase.claimed)
        self.assertIsNotNone(self.purchase.claimedAt)
        self.assertEqual(BotMember.objects.count(), 1)

    def test_unverified_email_cannot_repair_or_claim(self):
        self.owner.profile.email_verified = False
        self.owner.profile.save(update_fields=['email_verified'])
        self.assertIsNone(self.reconcile())
        self.assert_untouched()

    def test_cached_verified_profile_cannot_override_database(self):
        type(self.owner.profile).objects.filter(pk=self.owner.profile.pk).update(email_verified=False)
        self.assertIsNone(self.reconcile())
        self.assert_untouched()

    def test_other_discord_owns_email_conflict_does_not_merge(self):
        now = timezone.now()
        BotMember.objects.create(id='other-member', discordUserId='100000000000000002',
            discordUserTag='Other', email=self.owner.email, createdAt=now, updatedAt=now)
        self.assertIsNone(self.reconcile())
        self.assert_untouched()

    def test_previous_billing_history_requires_review_without_rewriting_payments(self):
        self.purchase.email = self.member.email
        self.purchase.save(update_fields=['email'])
        self.assertIsNone(self.reconcile())
        self.assert_untouched()
        self.assertEqual(self.purchase.email, 'previous@example.test')

    def test_inactive_owner_cannot_claim(self):
        get_user_model().objects.filter(pk=self.owner.pk).update(is_active=False)
        self.assertIsNone(self.reconcile())
        self.assert_untouched()

    def test_pending_payment_is_not_claimed(self):
        self.purchase.status = 0
        self.purchase.save(update_fields=['status'])
        self.reconcile()
        self.member.refresh_from_db()
        self.purchase.refresh_from_db()
        self.assertEqual(self.member.tokenMission, 3)
        self.assertFalse(self.purchase.claimed)

    def test_no_discord_cannot_claim_by_email_alone(self):
        self.owner.profile.discord_user_id = None
        self.owner.profile.save(update_fields=['discord_user_id'])
        self.assertIsNone(self.reconcile())
        self.assert_untouched()

    def test_new_member_is_created_once_for_verified_identity(self):
        self.member.delete()
        first = self.reconcile()
        second = self.reconcile()
        self.assertEqual(first.pk, second.pk)
        self.assertEqual(BotMember.objects.count(), 1)
        self.assertEqual((second.tokenMission, second.tokenXpBoost), (1, 1))

    def test_cannot_take_another_discord_member_when_own_member_is_missing(self):
        self.member.email = self.owner.email
        self.member.discordUserId = '100000000000000002'
        self.member.save(update_fields=['email', 'discordUserId'])
        self.assertIsNone(self.reconcile())
        self.member.refresh_from_db()
        self.purchase.refresh_from_db()
        self.assertEqual(self.member.discordUserId, '100000000000000002')
        self.assertFalse(self.purchase.claimed)

    def test_claim_failure_rolls_back_email_change(self):
        from django.db import DatabaseError
        with patch('home.views._claim_transactions_for_member', side_effect=DatabaseError('example failure')):
            self.assertIsNone(self.reconcile())
        self.assert_untouched()

    def test_password_login_reconciles_verified_identity(self):
        self.assertTrue(self.client.login(username=self.owner.username, password='example-only'))
        self.member.refresh_from_db()
        self.purchase.refresh_from_db()
        self.assertEqual(self.member.email, self.owner.email)
        self.assertTrue(self.purchase.claimed)

    def test_confirmation_link_reconciles_only_after_verification(self):
        self.owner.profile.email_verified = False
        self.owner.profile.save(update_fields=['email_verified'])
        token = signing.dumps({'uid': self.owner.pk, 'email': self.owner.email}, salt='email-verify')
        response = self.client.get(reverse('verify_email', args=[token]))
        self.assertEqual(response.status_code, 200)
        self.purchase.refresh_from_db()
        self.assertTrue(self.purchase.claimed)


if ISOLATED:
    import unittest
    from django.apps import apps
    if connection.vendor != 'sqlite' or connection.settings_dict['NAME'] != ':memory:':
        raise RuntimeError('Only isolated in-memory database is allowed')
    with connection.schema_editor() as editor:
        for model in apps.get_models():
            if model._meta.managed and not model._meta.proxy:
                editor.create_model(model)
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(PaymentIdentityTests)
    if '--related' in sys.argv:
        from . import test_asaas
        suite.addTests(unittest.defaultTestLoader.loadTestsFromModule(test_asaas))
    # Existing checkout tests mock Asaas responses and assert its production URL.
    with override_settings(ASAAS_API_BASE='https://api.asaas.com/v3'):
        result = unittest.TextTestRunner(verbosity=2).run(suite)
    sys.exit(0 if result.wasSuccessful() else 1)
