package com.sonarium.app

import android.app.Application

class SonariumApplication : Application() {
  override fun onCreate() {
    super.onCreate()
    SonariumDiagnostics.onAppCreate(this)
  }
}
