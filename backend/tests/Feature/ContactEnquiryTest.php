<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ContactEnquiryTest extends TestCase
{
    use RefreshDatabase;

    public function test_public_visitor_can_submit_contact_enquiry(): void
    {
        $response = $this->postJson('/api/v1/public/contact', [
            'full_name' => 'Amina Bello',
            'email' => 'amina@example.com',
            'phone' => '08031234567',
            'topic' => 'Customer Support',
            'message' => 'Hello, I need help checking my recent MTN data purchase.',
        ]);

        $response->assertStatus(201)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.status', 'new');

        $this->assertDatabaseHas('contact_enquiries', [
            'full_name' => 'Amina Bello',
            'email' => 'amina@example.com',
            'topic' => 'Customer Support',
            'status' => 'new',
        ]);
    }

    public function test_public_contact_enquiry_validates_required_fields(): void
    {
        $response = $this->postJson('/api/v1/public/contact', [
            'full_name' => 'A',
            'email' => 'not-an-email',
            'phone' => '12',
            'topic' => 'Invalid Topic',
            'message' => 'short',
        ]);

        $response->assertStatus(422)
            ->assertJsonValidationErrors(['full_name', 'email', 'phone', 'topic', 'message']);
    }

    public function test_admin_can_list_and_update_contact_enquiries_while_customer_is_forbidden(): void
    {
        $create = $this->postJson('/api/v1/public/contact', [
            'full_name' => 'Sadiq Musa',
            'email' => 'sadiq@example.com',
            'phone' => '08091234567',
            'topic' => 'Reseller Onboarding',
            'message' => 'I would like to upgrade my account to a reseller tier.',
        ]);

        $create->assertStatus(201);
        $enquiryId = (string) $create->json('data.id');

        $customer = User::create([
            'full_name' => 'Test Customer',
            'email' => 'customer-' . Str::random(6) . '@example.com',
            'phone' => '0803' . random_int(1000000, 9999999),
            'password' => 'Password123',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
        Sanctum::actingAs($customer);
        $this->getJson('/api/v1/admin/contact-enquiries')->assertStatus(403);

        $admin = User::create([
            'full_name' => 'Test Admin',
            'email' => 'admin-' . Str::random(6) . '@example.com',
            'phone' => '0803' . random_int(1000000, 9999999),
            'password' => 'Password123',
            'role' => 'admin',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
        Sanctum::actingAs($admin);

        $this->getJson('/api/v1/admin/contact-enquiries')
            ->assertStatus(200)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.items.0.id', $enquiryId);

        $this->patchJson("/api/v1/admin/contact-enquiries/{$enquiryId}/status", [
            'status' => 'resolved',
        ])
            ->assertStatus(200)
            ->assertJsonPath('data.status', 'resolved');

        $this->assertDatabaseHas('contact_enquiries', [
            'id' => $enquiryId,
            'status' => 'resolved',
        ]);
    }
}
