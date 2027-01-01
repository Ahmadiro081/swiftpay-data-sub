<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AdminPopupNoticeTest extends TestCase
{
    use RefreshDatabase;

    private function createUser(string $role): User
    {
        $suffix = Str::lower(Str::random(8));

        return User::create([
            'full_name' => ucfirst($role) . ' User',
            'email' => "{$role}-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => $role,
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
    }

    public function test_customer_cannot_update_popup_notice(): void
    {
        Sanctum::actingAs($this->createUser('customer'));

        $this->patchJson('/api/v1/admin/notifications/popup', [
            'active' => true,
            'title' => 'MTN SERVICE UPDATE',
            'message' => 'Test message',
        ])->assertStatus(403);
    }

    public function test_admin_can_publish_and_clear_popup_notice_and_public_status_reflects_it(): void
    {
        Sanctum::actingAs($this->createUser('admin'));

        $publish = $this->patchJson('/api/v1/admin/notifications/popup', [
            'active' => true,
            'title' => 'MTN SERVICE UPDATE',
            'message' => 'MTN 5GB & 10GB plans are temporarily unavailable.',
        ]);

        $publish->assertStatus(200)
            ->assertJsonPath('success', true)
            ->assertJsonPath('popup_notice.active', true)
            ->assertJsonPath('popup_notice.title', 'MTN SERVICE UPDATE');

        $popupId = (string) $publish->json('popup_notice.id');
        $this->assertNotEmpty($popupId);

        $statusAfterPublish = $this->getJson('/api/v1/platform/status');
        $statusAfterPublish->assertStatus(200)
            ->assertJsonPath('data.popup_notice.active', true)
            ->assertJsonPath('data.popup_notice.id', $popupId)
            ->assertJsonPath('data.popup_notice.title', 'MTN SERVICE UPDATE')
            ->assertJsonPath('data.popup_notice.message', 'MTN 5GB & 10GB plans are temporarily unavailable.');

        $clear = $this->patchJson('/api/v1/admin/notifications/popup', [
            'active' => false,
        ]);

        $clear->assertStatus(200)
            ->assertJsonPath('success', true)
            ->assertJsonPath('popup_notice.active', false);

        $this->getJson('/api/v1/platform/status')
            ->assertStatus(200)
            ->assertJsonPath('data.popup_notice.active', false);
    }
}
